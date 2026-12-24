import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { orcaProgram } from './sessions.mjs'

const ROLES = ['fix', 'grade', 'general']
const TIERS = [1, 2, 3]
const MAX_COST_CAP = 1000
const RUN_TIMEOUT_MS = 15000
const MAX_ANSWER_BYTES = 8 * 1024 * 1024
const POOL_KEPT_MS = 5 * 60 * 1000

const NO_CLI = 'Không tìm thấy công cụ phân vai của harness (man-dispatch).'
const CHANGED = 'Bảng phân vai vừa đổi ở nơi khác. Hãy xem trước lại.'
const NO_CONFIG = 'Chưa có bảng phân vai (orca-workers.json).'

const TRANSLATIONS = [
  [/^config-changed/, () => CHANGED],
  [/^config-missing/, () => NO_CONFIG],
  [/^config-not-json/, () => 'Bảng phân vai không phải JSON hợp lệ.'],
  [/^write-conflict/, () => 'Bảng phân vai đang được ghi ở nơi khác. Hãy thử lại.'],
  [/^cost-cap-required/, () => 'Agent mới cần mức trần chi phí.'],
  [/^model-conflict/, () => 'Model này đã được khai với bậc khác.'],
  [/\.effort:/, (text) => `Mức effort của vai không hợp với agent này: ${text}`],
  [/\.models:|^--models required/, (text) => `Model của vai không hợp lệ: ${text}`]
]

function cliError(text) {
  const known = TRANSLATIONS.find(([pattern]) => pattern.test(text))
  return new Error(known ? known[1](text) : `Công cụ phân vai báo lỗi: ${text}`)
}

export function defaultConfigFile() {
  return path.join(process.env.AGENTS_HOME || path.join(os.homedir(), '.agents'), 'orca-workers.json')
}

export function findCli() {
  const files = ['.claude', '.agents'].map((folder) => path.join(os.homedir(), folder, 'skills', 'man-dispatch', 'scripts', 'worker-config.cjs'))
  return files.find((file) => existsSync(file)) ?? null
}

// A failed command still answers with JSON on stdout; only a run without a whole answer rejects.
const run = (program, args, env) => new Promise((resolve, reject) => {
  const options = { env, timeout: RUN_TIMEOUT_MS, maxBuffer: MAX_ANSWER_BYTES, windowsHide: true }
  execFile(program, args, options, (error, stdout) => {
    if (error && (error.killed || !stdout)) return reject(error)
    resolve(stdout)
  })
})

// The plugin runs inside Orca's own program, which acts as Node only when told to.
export const runNode = (args) => run(process.execPath, args, { ...process.env, ELECTRON_RUN_AS_NODE: '1' })
export const runOrca = (args) => run(orcaProgram(), args, process.env)

async function answerOf(start, who) {
  let stdout
  try {
    stdout = await start()
  } catch (error) {
    throw new Error(error.killed ? `${who} không trả lời kịp.` : `Không chạy được ${who}: ${error.message}`)
  }
  try {
    const answer = JSON.parse(stdout)
    if (answer && typeof answer === 'object') return answer
  } catch {
    // Reported below, like any other answer that is not an object.
  }
  throw new Error(`${who} trả lời không đọc được.`)
}

const list = (value) => (Array.isArray(value) ? value : [])
const entryOf = (object, key) => (object && Object.hasOwn(object, key) ? object[key] : null)
const declaredModel = (config, agent, model) => list(entryOf(config?.agents, agent)?.models).find((one) => one?.id === model) ?? null

// With several models on one agent the harness takes the one whose tier fits the task, so all of them are named.
function chainOf(config, role) {
  const entry = entryOf(config?.roles, role)
  if (!entry) return []
  return [entry.agent, ...list(entry.fallback)].map((agent) => {
    const [model = null, ...others] = list(entry.models).filter((id) => declaredModel(config, agent, id))
    return { agent, model, others }
  })
}

const rowsOf = (config) => ROLES.filter((role) => entryOf(config?.roles, role))
  .map((role) => ({ role, chain: chainOf(config, role), lastModel: entryOf(config.lastModels, role)?.model ?? null }))

const emptyView = { ready: false, error: null, missing: false, rows: [] }

function viewOf({ ok, missing, config, errors, error }) {
  if (missing) return { ready: true, error: null, missing: true, rows: [] }
  const problem = ok ? null : cliError(list(errors).join('; ') || String(error)).message
  return { ready: true, error: problem, missing: false, rows: rowsOf(config) }
}

// A value goes to a command line, where a leading dash is an option and a comma splits a list.
function requireValue(value, what) {
  const isSafe = typeof value === 'string' && value !== '' && !value.startsWith('-') && !/[,\p{Cc}]/u.test(value)
  if (!isSafe) throw new Error(`${what} không hợp lệ.`)
}

function checkedInput({ role, agent, model, tier, costCap, revision } = {}) {
  if (!ROLES.includes(role)) throw new Error('Vai không hợp lệ.')
  requireValue(agent, 'Agent')
  requireValue(model, 'Model')
  if (tier != null && !TIERS.includes(tier)) throw new Error('Bậc model phải là 1, 2 hoặc 3.')
  const isCost = typeof costCap === 'number' && costCap > 0 && costCap <= MAX_COST_CAP
  if (costCap != null && !isCost) throw new Error(`Trần chi phí phải là số lớn hơn 0 và không quá ${MAX_COST_CAP}.`)
  return { role, agent, model, tier, costCap, revision }
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

export function createWorkerRoles({
  configFile = defaultConfigFile(),
  cliFile = findCli(),
  runNode: startNode = runNode,
  runOrca: startOrca = runOrca,
  tempDir = os.tmpdir(),
  now = Date.now
} = {}) {
  const pools = new Map()
  let kept = emptyView
  let queue = Promise.resolve()

  // One change at a time, so that a save cannot run between the steps of another one.
  function oneAtATime(job) {
    const done = queue.then(job)
    queue = done.catch(() => {})
    return done
  }

  async function cli(file, args) {
    if (!cliFile) throw new Error(NO_CLI)
    return answerOf(() => startNode([cliFile, '--file', file, ...args]), 'Công cụ phân vai')
  }

  async function change(file, args) {
    const answer = await cli(file, args)
    if (!answer.ok) throw cliError(String(answer.error))
    return answer
  }

  // → the config, or null when there is none. An invalid one is returned as it is: the CLI judges a change.
  async function configIn(file) {
    const answer = await cli(file, ['show'])
    if (answer.config) return answer.config
    if (answer.missing) return null
    throw cliError(String(answer.error))
  }

  async function orca(args) {
    const answer = await answerOf(() => startOrca([...args, '--json']), 'Orca')
    if (!answer.ok) throw new Error(`Orca báo lỗi: ${answer.error?.message ?? 'không rõ'}`)
    return answer.result
  }

  async function installedAgents() {
    const result = await orca(['agent', 'installed'])
    return list(result?.agents).filter((agent) => typeof agent?.id === 'string')
  }

  async function requireAgent(config, agent) {
    if (entryOf(config?.agents, agent)) return
    if ((await installedAgents()).some(({ id }) => id === agent)) return
    throw new Error('Agent không có trong Orca hay bảng phân vai.')
  }

  async function poolOf(agent) {
    const known = pools.get(agent)
    if (known && now() - known.at < POOL_KEPT_MS) return known.models
    const result = await orca(['agent', 'models', '--agent', agent])
    const models = list(result?.models).filter((model) => typeof model?.id === 'string')
    pools.set(agent, { at: now(), models })
    return models
  }

  async function refresh() {
    try {
      kept = viewOf(await cli(configFile, ['show']))
    } catch (error) {
      kept = { ready: true, error: error.message, missing: false, rows: [] }
    }
  }

  async function agents() {
    const config = await configIn(configFile)
    const found = (await installedAgents()).map(({ id, name }) => ({ id, name: name ?? id, declared: Boolean(entryOf(config?.agents, id)) }))
    return { agents: found.sort((a, b) => b.declared - a.declared) }
  }

  async function models({ agent } = {}) {
    requireValue(agent, 'Agent')
    const config = await configIn(configFile)
    await requireAgent(config, agent)
    const found = (await poolOf(agent)).map(({ id, label }) => {
      const declared = declaredModel(config, agent, id)
      return { id, label: label ?? id, declared: Boolean(declared), tier: declared?.tier ?? null }
    })
    return { models: found.sort((a, b) => b.declared - a.declared) }
  }

  async function realBytes() {
    try {
      return await readFile(configFile)
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error(NO_CONFIG)
      throw new Error(`Không đọc được bảng phân vai: ${error.message}`)
    }
  }

  // → the CLI commands that make this change on `config`.
  async function commandsFor(config, { role, agent, model, tier, costCap }) {
    const previous = entryOf(config?.roles, role)
    if (!previous) throw new Error('Bảng phân vai chưa có vai này.')
    await requireAgent(config, agent)
    const addsAgent = !entryOf(config.agents, agent)
    const addsModel = !declaredModel(config, agent, model)
    if (addsModel && !(await poolOf(agent)).some(({ id }) => id === model)) throw new Error('Model không có trong danh sách của agent này.')
    if (addsModel && tier == null) throw new Error('Model mới cần chọn bậc (1, 2 hoặc 3).')
    if (addsAgent && costCap == null) throw new Error('Agent mới cần mức trần chi phí.')
    // The picked model becomes the only one of its agent, so that every task of the role gets it.
    const rest = [previous.agent, ...list(previous.fallback)].filter((host) => host !== agent)
    const isKept = (id) => id !== model && !declaredModel(config, agent, id) && rest.some((host) => declaredModel(config, host, id))
    const others = list(previous.models).filter(isKept)
    const cost = addsAgent ? ['--cost-cap', String(costCap)] : []
    return {
      addsAgent,
      addsModel,
      add: addsModel ? ['add-model', agent, '--model', model, '--tier', String(tier), ...cost] : null,
      set: ['set', role, '--agent', agent, '--models', [model, ...others].join(',')]
    }
  }

  // Makes the change on a copy of the config, so that all of it is judged before the real file is touched.
  async function rehearse(input) {
    const bytes = await realBytes()
    const folder = await mkdtemp(path.join(tempDir, 'control-room-roles-'))
    try {
      const copy = path.join(folder, 'orca-workers.json')
      await writeFile(copy, bytes)
      const commands = await commandsFor(await configIn(copy), input)
      if (commands.add) await change(copy, commands.add)
      // The CLI writes the same bytes for the same change, so this is what the real file is after its own first step.
      const afterAdd = sha256(await readFile(copy))
      await change(copy, commands.set)
      return { ...commands, chain: chainOf(await configIn(copy), input.role), revision: sha256(bytes), afterAdd }
    } finally {
      await rm(folder, { recursive: true, force: true })
    }
  }

  async function preview(input) {
    const checked = checkedInput(input)
    return oneAtATime(async () => {
      const { chain, addsModel, addsAgent, revision } = await rehearse(checked)
      return { chain, addsModel, addsAgent, revision }
    })
  }

  async function save(input) {
    const checked = checkedInput(input)
    requireValue(checked.revision, 'Mã bản xem trước')
    return oneAtATime(async () => {
      if (sha256(await realBytes()) !== checked.revision) throw new Error(CHANGED)
      const { add, set, afterAdd } = await rehearse(checked)
      if (add) await change(configFile, [...add, '--expect-revision', checked.revision])
      await change(configFile, [...set, '--expect-revision', afterAdd]).catch((error) => {
        // Two commands cannot be one step: the first one stays when the second one fails.
        throw add ? new Error(`Model đã được khai báo, nhưng bước đổi vai báo lỗi: ${error.message}`) : error
      })
      await refresh()
      return { rows: kept.rows }
    })
  }

  return { view: () => kept, refresh, agents, models, preview, save }
}
