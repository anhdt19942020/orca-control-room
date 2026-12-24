import { createReadStream } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'

const WINDOW_MS = 24 * 60 * 60 * 1000
const CHUNK_BYTES = 1024 * 1024
const NEWLINE = 10
const SHOWN_MODELS = 4

// claude-opus-5-6 → Opus 5.6; claude-haiku-4-5-20251001 → Haiku 4.5
export function modelName(id) {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id)
  if (!match) return id
  const [, family, major, minor] = match
  return `${family[0].toUpperCase()}${family.slice(1)} ${minor ? `${major}.${minor}` : major}`
}

// → { id, model, output, at } of an answer line in a session log, or null.
function answerIn(line) {
  if (!line.includes('"usage"') || !line.includes('"assistant"')) return null
  try {
    const { type, timestamp, message } = JSON.parse(line)
    if (type !== 'assistant' || !message?.id || !message.usage) return null
    return { id: message.id, model: message.model, output: message.usage.output_tokens ?? 0, at: Date.parse(timestamp) }
  } catch {
    return null
  }
}

// → [{ name, percent, messages }], the largest share first, with the small ones joined.
export function modelShares(answers) {
  const byModel = new Map()
  for (const { model, output } of answers) {
    const known = byModel.get(model) ?? { name: modelName(model), output: 0, messages: 0 }
    byModel.set(model, { ...known, output: known.output + output, messages: known.messages + 1 })
  }
  const ranked = [...byModel.values()].filter(({ output }) => output > 0).sort((a, b) => b.output - a.output)
  const all = ranked.reduce((total, { output }) => total + output, 0)
  const rest = ranked.slice(SHOWN_MODELS)
  const other = { name: 'Khác', output: rest.reduce((total, { output }) => total + output, 0), messages: rest.reduce((total, { messages }) => total + messages, 0) }
  const shown = rest.length > 0 ? [...ranked.slice(0, SHOWN_MODELS), other] : ranked
  return shown.map(({ name, output, messages }) => ({ name, percent: Math.round((output / all) * 100), messages }))
}

// Reads the Claude session logs below `root`. Every scan reads only what was added since the last one.
// Keeps the model, size and time of each answer in memory; never the text.
export function createModelUsage({ root, now = Date.now }) {
  const readUpTo = new Map()
  const answers = new Map()

  // One answer is logged on several lines, and a resumed session copies old lines to a new file: the id counts once.
  function add(answer, since) {
    if (!answer || !(answer.at >= since)) return
    const known = answers.get(answer.id)
    if (!known || answer.output > known.output) answers.set(answer.id, answer)
  }

  async function readNew(file, size, since) {
    const known = readUpTo.get(file) ?? 0
    // A file that shrank was rewritten.
    const start = known > size ? 0 : known
    readUpTo.set(file, start)
    if (start === size) return
    let rest = Buffer.alloc(0)
    for await (const chunk of createReadStream(file, { start, end: size - 1, highWaterMark: CHUNK_BYTES })) {
      const bytes = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk
      const end = bytes.lastIndexOf(NEWLINE) + 1
      bytes.toString('utf8', 0, end).split('\n').forEach((line) => add(answerIn(line), since))
      rest = bytes.subarray(end)
    }
    // An unfinished last line is read again next time.
    readUpTo.set(file, size - rest.length)
  }

  async function scan() {
    const since = now() - WINDOW_MS
    const names = await readdir(root, { recursive: true })
    for (const name of names.filter((found) => found.endsWith('.jsonl'))) {
      const file = path.join(root, name)
      // A log can be removed between the listing and the reading.
      const info = await stat(file).catch(() => null)
      if (info && info.mtimeMs >= since) await readNew(file, info.size, since).catch(() => null)
    }
    for (const [id, { at }] of answers) if (at < since) answers.delete(id)
    return modelShares(answers.values())
  }

  return { scan }
}
