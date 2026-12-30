import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createQueue, list, requireValue } from './orca-agents.mjs'
import { defaultOrcaDataDir } from './orca-data-dir.mjs'

const textOrNull = (value) => (typeof value === 'string' ? value : null)

// → Map(botId → { model, effort }) from Orca's saved state. The format is Orca's own, so this may throw at any step.
export async function readBotLaunches(orcaDataDir) {
  const index = JSON.parse(await readFile(path.join(orcaDataDir, 'orca-profile-index.json'), 'utf8'))
  // Loaded here, so that a runtime without SQLite fails like any unreadable database.
  const { DatabaseSync } = await import('node:sqlite')
  const database = new DatabaseSync(path.join(orcaDataDir, 'profiles', index.activeProfileId, 'profile-state.db'), { readOnly: true })
  try {
    const { payload } = database.prepare("SELECT payload FROM profile_state_documents WHERE domain = 'bots'").get()
    const saved = JSON.parse(payload).filter((bot) => typeof bot?.id === 'string')
    return new Map(saved.map(({ id, launch }) => [id, { model: textOrNull(launch?.model), effort: textOrNull(launch?.options?.effort) }]))
  } finally {
    database.close()
  }
}

const effortsOf = (model) => list(model.efforts)
  .filter((effort) => typeof effort?.value === 'string')
  .map(({ value, label }) => ({ value, label: label ?? value }))

function checkedInput({ bots, agent, model, effort } = {}) {
  if (!Array.isArray(bots) || bots.length === 0) throw new Error('Chưa chọn bot nào.')
  bots.forEach((id) => requireValue(id, 'Bot'))
  if (new Set(bots).size !== bots.length) throw new Error('Danh sách bot bị trùng.')
  requireValue(agent, 'Agent')
  requireValue(model, 'Model')
  if (effort != null) requireValue(effort, 'Effort')
  return { ids: bots, agent, model, effort }
}

export function createBotModels({
  orcaAgents,
  orcaDataDir = defaultOrcaDataDir(),
  readLaunches = readBotLaunches
}) {
  const oneAtATime = createQueue()
  let kept = { ready: false, error: null, rows: [] }

  async function botList() {
    const result = await orcaAgents.call(['bot', 'list'])
    return list(result?.bots)
      .filter((bot) => typeof bot?.id === 'string')
      .map(({ id, name, agent, paused }) => ({ id, name: textOrNull(name) ?? id, agent: textOrNull(agent), paused: Boolean(paused) }))
  }

  // Unreadable saved state only leaves model and effort unknown; the bots are still listed.
  async function launchesById() {
    try {
      return await readLaunches(orcaDataDir)
    } catch {
      return new Map()
    }
  }

  async function readView() {
    try {
      const bots = await botList()
      const launches = await launchesById()
      kept = { ready: true, error: null, rows: bots.map((bot) => ({ ...bot, launch: launches.get(bot.id) ?? null })) }
    } catch (error) {
      kept = { ready: true, error: error.message, rows: [] }
    }
  }

  async function requireAgent(agent) {
    if ((await orcaAgents.installed()).some(({ id }) => id === agent)) return
    throw new Error('Agent không có trong Orca.')
  }

  async function agents() {
    return { agents: (await orcaAgents.installed()).map(({ id, name }) => ({ id, name: name ?? id })) }
  }

  async function models({ agent } = {}) {
    requireValue(agent, 'Agent')
    await requireAgent(agent)
    const pool = await orcaAgents.models(agent)
    return { models: pool.map((model) => ({ id: model.id, label: model.label ?? model.id, efforts: effortsOf(model) })) }
  }

  // → the picked bots, once every value is known to Orca.
  async function judged({ ids, agent, model, effort }) {
    const byId = new Map((await botList()).map((bot) => [bot.id, bot]))
    if (!ids.every((id) => byId.has(id))) throw new Error('Bot không còn trong Orca.')
    await requireAgent(agent)
    const picked = (await orcaAgents.models(agent)).find(({ id }) => id === model)
    if (!picked) throw new Error('Model không có trong danh sách của agent này.')
    if (effort != null && !effortsOf(picked).some(({ value }) => value === effort)) throw new Error('Model này không có mức effort đó.')
    return ids.map((id) => byId.get(id))
  }

  async function setBot({ id, name, agent: previous }, { agent, model, effort }) {
    // The agent is named only when it changes, because a switch of agent clears the bot's model and options.
    const switched = previous !== agent ? ['--agent', agent] : []
    const level = effort ? ['--effort', effort] : []
    try {
      await orcaAgents.call(['bot', 'set', '--bot', id, ...switched, '--model', model, ...level])
      return { id, name, ok: true, error: null }
    } catch (error) {
      return { id, name, ok: false, error: error.message }
    }
  }

  async function save(input) {
    const checked = checkedInput(input)
    return oneAtATime(async () => {
      const results = []
      // One bot after another: all of them are written to the same saved state.
      for (const bot of await judged(checked)) results.push(await setBot(bot, checked))
      await readView()
      return { results, rows: kept.rows }
    })
  }

  // A reading waits for a running save, so that an older answer cannot replace what the save has just read.
  return { view: () => kept, refresh: () => oneAtATime(readView), agents, models, save }
}
