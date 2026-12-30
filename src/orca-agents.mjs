import { execFile } from 'node:child_process'
import { orcaProgram } from './orca-worktrees.mjs'

const RUN_TIMEOUT_MS = 15000
const MAX_ANSWER_BYTES = 8 * 1024 * 1024
const POOL_KEPT_MS = 5 * 60 * 1000

// A failed command still answers with JSON on stdout; only a run without a whole answer rejects.
export const run = (program, args, env) => new Promise((resolve, reject) => {
  const options = { env, timeout: RUN_TIMEOUT_MS, maxBuffer: MAX_ANSWER_BYTES, windowsHide: true }
  execFile(program, args, options, (error, stdout) => {
    if (error && (error.killed || !stdout)) return reject(error)
    resolve(stdout)
  })
})

export const runOrca = (args) => run(orcaProgram(), args, process.env)

export async function answerOf(start, who) {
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

export const list = (value) => (Array.isArray(value) ? value : [])

// A value goes to a command line, where a leading dash is an option and a comma splits a list.
export function requireValue(value, what) {
  const isSafe = typeof value === 'string' && value !== '' && !value.startsWith('-') && !/[,\p{Cc}]/u.test(value)
  if (!isSafe) throw new Error(`${what} không hợp lệ.`)
}

// → a function that runs its jobs one after another, so that no job runs between the steps of another one.
export function createQueue() {
  let last = Promise.resolve()
  return (job) => {
    const done = last.then(job)
    last = done.catch(() => {})
    return done
  }
}

export function createOrcaAgents({ runOrca: startOrca = runOrca, now = Date.now } = {}) {
  const pools = new Map()

  async function call(args) {
    const answer = await answerOf(() => startOrca([...args, '--json']), 'Orca')
    if (!answer.ok) throw new Error(`Orca báo lỗi: ${answer.error?.message ?? 'không rõ'}`)
    return answer.result
  }

  async function installed() {
    const result = await call(['agent', 'installed'])
    return list(result?.agents).filter((agent) => typeof agent?.id === 'string')
  }

  async function models(agent) {
    const known = pools.get(agent)
    if (known && now() - known.at < POOL_KEPT_MS) return known.models
    const result = await call(['agent', 'models', '--agent', agent])
    const found = list(result?.models).filter((model) => typeof model?.id === 'string')
    pools.set(agent, { at: now(), models: found })
    return found
  }

  return { call, installed, models }
}
