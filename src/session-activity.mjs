// Follows the logs of the sessions Orca shows, reading only what was added since the last call.
import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { createAddedLines } from './added-lines.mjs'
import { contextSettings, contextUse } from './context-use.mjs'
import { modelName } from './model-usage.mjs'
import { readNativeSessions } from './native-sessions.mjs'
import { createSessionLog } from './session-log.mjs'
import { RISKS } from './thresholds.mjs'

const SEARCH_AGAIN_MS = 60 * 1000
// The id becomes part of a path, so only the shape of a session id is accepted.
const SESSION_ID = /^[\w-]+$/

const UNKNOWN = {
  context: null, leaseUntil: null, model: null, lastProgressAt: null, thinkingSince: null, running: null, awaiting: null,
  question: null, activity: null, step: null, tests: null, edits: null, writes: null, repeatedError: null
}

// `settingsFile` stands in when the database names no settings folder for a session.
export function createSessionActivity({ root, databaseFile, settingsFile, now = Date.now }) {
  const sessions = new Map()
  const misses = new Map()
  let last = Promise.resolve()

  async function findLog(claudeId) {
    if (!SESSION_ID.test(claudeId ?? '')) return null
    if (now() - misses.get(claudeId) < SEARCH_AGAIN_MS) return null
    const folders = await readdir(root, { withFileTypes: true }).catch(() => [])
    for (const folder of folders.filter((entry) => entry.isDirectory())) {
      const file = path.join(root, folder.name, `${claudeId}.jsonl`)
      if (!(await stat(file).catch(() => null))) continue
      return file
    }
    misses.set(claudeId, now())
    return null
  }

  async function follow(session, file) {
    const info = await stat(file)
    const known = session.logs.get(file) ?? { log: createSessionLog() }
    session.logs.set(file, known)
    await session.read(file, info.size, (line) => known.log.add(line), () => { known.log = createSessionLog() })
    return known.log.view()
  }

  async function subagentLogs(file) {
    const folder = path.join(file.slice(0, -'.jsonl'.length), 'subagents')
    const names = await readdir(folder, { recursive: true }).catch(() => [])
    return names.filter((name) => name.endsWith('.jsonl')).map((name) => path.join(folder, name))
  }

  async function realPathOf({ realPaths }, file) {
    if (!realPaths.has(file)) realPaths.set(file, await realpath(file).catch(() => file))
    return realPaths.get(file)
  }

  async function latestWrites(session, views) {
    const byFile = new Map()
    for (const write of views.flatMap((view) => view.writes)) {
      const file = await realPathOf(session, write.file)
      if (!(byFile.get(file)?.at >= write.at)) byFile.set(file, { ...write, file })
    }
    return [...byFile.values()]
  }

  async function activityOf(session, file, settings) {
    const main = await follow(session, file)
    const subagents = []
    for (const found of await subagentLogs(file)) {
      // One subagent log that cannot be read costs only itself.
      const view = await follow(session, found).catch(() => null)
      if (view) subagents.push(view)
    }
    const views = [main, ...subagents]
    const writes = await latestWrites(session, views)
    const edited = views.map((view) => view.edits).filter(Boolean)
    const times = views.map((view) => view.lastProgressAt).filter((at) => at !== null)
    // The log of a subagent has no end line; one that wrote nothing lately is taken as finished.
    const looping = subagents.find((view) => view.repeatedError && now() - view.lastProgressAt < RISKS.noProgressMs)
    return {
      context: contextUse({ tokens: main.contextTokens, model: main.model, compactions: main.compactions, settings }),
      model: main.model && modelName(main.model),
      lastProgressAt: times.length > 0 ? Math.max(...times) : null,
      thinkingSince: main.thinkingSince,
      // While a subagent works, the main log has the open call that started it or Orca lists it as a child.
      running: main.running,
      awaiting: main.awaiting,
      question: main.question,
      activity: main.activity,
      step: main.step,
      tests: main.tests,
      edits: edited.length > 0
        ? { added: edited.reduce((sum, edit) => sum + edit.added, 0), removed: edited.reduce((sum, edit) => sum + edit.removed, 0), files: writes.length }
        : null,
      writes: writes.filter(({ at }) => now() - at <= RISKS.sameFileMs),
      repeatedError: main.repeatedError ?? looping?.repeatedError ?? null
    }
  }

  async function entryOf(id, record, settingsOf) {
    const unknown = { ...UNKNOWN, leaseUntil: record?.leaseUntil ?? null }
    try {
      const claudeId = record?.claudeSessionId
      if (sessions.get(id)?.claudeId !== claudeId) sessions.delete(id)
      if (!sessions.has(id)) {
        const file = await findLog(claudeId)
        if (!file) return unknown
        sessions.set(id, { claudeId, file, read: createAddedLines(), logs: new Map(), realPaths: new Map() })
      }
      const session = sessions.get(id)
      return { ...unknown, ...(await activityOf(session, session.file, await settingsOf(record.configDir))) }
    } catch {
      // Read from the start next time, because a half-read log gives wrong counts.
      sessions.delete(id)
      return unknown
    }
  }

  async function readNow(ids) {
    for (const id of sessions.keys()) if (!ids.includes(id)) sessions.delete(id)
    const records = await readNativeSessions(databaseFile, ids).catch((error) => {
      throw new Error(`Không đọc được dữ liệu phiên của Orca: ${error.message}`)
    })
    const known = new Set([...records.values()].map((record) => record.claudeSessionId))
    for (const claudeId of misses.keys()) if (!known.has(claudeId)) misses.delete(claudeId)
    const read = new Map()
    const settingsOf = (configDir) => {
      const file = configDir ? path.join(configDir, 'settings.json') : settingsFile
      if (!read.has(file)) read.set(file, readFile(file, 'utf8').then(JSON.parse).catch(() => null).then(contextSettings))
      return read.get(file)
    }
    const entries = new Map()
    for (const id of ids) entries.set(id, await entryOf(id, records.get(id), settingsOf))
    return entries
  }

  // One read at a time: two at once would read the same added lines twice.
  function read(ids) {
    last = last.catch(() => null).then(() => readNow(ids))
    return last
  }

  return { read }
}
