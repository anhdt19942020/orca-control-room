import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { readAcceptance } from './acceptance-ledger.mjs'
import { availableBytes } from './available-memory.mjs'
import { createBotModels } from './bot-models.mjs'
import { cpuLoad } from './cpu.mjs'
import { placeOf } from './git-place.mjs'
import { createProcessReader } from './host-probe.mjs'
import { readHostSnapshot } from './host-snapshot.mjs'
import { createLoadAdvice } from './load-advice.mjs'
import { machineView } from './machine.mjs'
import { createOrcaAgents } from './orca-agents.mjs'
import { performanceOf, tasksFrom } from './performance.mjs'
import { createQueueTracker } from './queue-tracker.mjs'
import { repeat } from './repeat.mjs'
import { safely } from './safely.mjs'
import { isShown, openTarget, readWorktrees, sessionsFrom } from './sessions.mjs'
import { createWorkerRoles } from './worker-roles.mjs'

const CPU_EVERY_MS = 1000
const QUEUE_EVERY_MS = 3000
const SESSIONS_EVERY_MS = 5000
const ACCEPTANCE_EVERY_MS = 15000
// The role config also changes outside the panel, from a chat.
const ROLES_EVERY_MS = 30000
// Bots are also added and changed outside the panel.
const BOTS_EVERY_MS = 30000
const CHART_KEPT_MS = 70000
// Older readings must not support a claim about what a session does now.
const FRESH_MS = 60000
const DURATIONS_KEY = 'host-queue.durations'

const cpuTimes = () => os.cpus().map((cpu) => cpu.times)

function startCpu() {
  const advice = createLoadAdvice()
  let before = cpuTimes()
  let latest = { load: null, chart: [], cores: before.length }
  const timer = setInterval(() => {
    const after = cpuTimes()
    const load = cpuLoad(before, after)
    before = after
    if (!load) return
    const at = Date.now()
    // Samples from the future are left over from before the clock was set back.
    const chart = [...latest.chart.filter((sample) => sample.at < at && at - sample.at <= CHART_KEPT_MS), { at, value: load.total }]
    latest = { load, chart, cores: after.length }
    advice.add({ at, cpuPercent: load.total, memoryFreePercent: (availableBytes() / os.totalmem()) * 100 })
  }, CPU_EVERY_MS)
  return { view: () => latest, adviceView: advice.view, stop: () => clearInterval(timer) }
}

// The queue and the machine section share one reading of the host snapshot.
function startQueueAndMachine(storage) {
  const probe = createProcessReader()
  let snapshot = null
  const tracker = createQueueTracker({
    readProcesses: probe.read,
    readSnapshot: async () => (snapshot = await readHostSnapshot()),
    placeOf,
    logsDir: path.join(os.homedir(), '.claude', 'ledger-test-logs'),
    loadDurations: () => storage.get(DURATIONS_KEY),
    saveDurations: (durations) => storage.set(DURATIONS_KEY, durations),
    report: (message) => console.error(message)
  })
  const stopRounds = repeat(tracker.refresh, QUEUE_EVERY_MS)
  return {
    queueView: () => tracker.view(Date.now()),
    machineView: () => machineView({ totalBytes: os.totalmem(), freeBytes: availableBytes(), snapshot, now: Date.now() }),
    stop: () => {
      stopRounds()
      probe.stop()
    }
  }
}

function startClaudeLogs() {
  let usage = { ready: false, error: null, models: [], tokens: null, questions: null }
  let activity = { byId: null, at: Date.now(), error: null }
  const thread = new Worker(new URL('./claude-logs-thread.mjs', import.meta.url))
  thread.on('message', (message) => {
    if (message.usage) usage = message.usage
    // A failed reading keeps the last one until it is too old to say anything about now.
    if (message.activity) activity = message.activity.byId ? { ...message.activity, at: Date.now() } : { ...activity, error: message.activity.error }
  })
  thread.on('error', (error) => {
    usage = { ...usage, error: error.message }
    activity = { ...activity, error: error.message }
  })
  return {
    usage: () => usage,
    // `error` says why nothing is known about what the sessions do, once that is certain.
    activities: () => {
      if (Date.now() - activity.at <= FRESH_MS) return { byId: activity.byId, error: null }
      return { byId: null, error: activity.error ?? 'nhật ký không cập nhật' }
    },
    watch: (ids) => thread.postMessage({ ids }),
    stop: () => thread.terminate()
  }
}

function startSessions(logs) {
  let state = { worktrees: null, at: 0, error: null }
  const reading = new AbortController()
  const rowsOf = (worktrees, activities) => sessionsFrom({ worktrees, activities, now: Date.now() })
  const stopRounds = repeat(async () => {
    try {
      const worktrees = await readWorktrees(reading.signal)
      // Tried here, so an answer in a shape that this code does not know is an error of this section only.
      rowsOf(worktrees, null)
      state = { worktrees, at: Date.now(), error: null }
      const agents = worktrees.flatMap((worktree) => worktree.agents ?? [])
      logs.watch(agents.filter((agent) => isShown(agent, Date.now())).map((agent) => agent.orcaSessionId).filter(Boolean))
    } catch (error) {
      state = { ...state, error: error.message }
    }
  }, SESSIONS_EVERY_MS)
  return {
    worktrees: () => state.worktrees ?? [],
    view: () => {
      const { byId, error: detailsError } = logs.activities()
      const activities = Date.now() - state.at <= FRESH_MS ? byId : null
      return { ready: state.worktrees !== null, error: state.error, detailsError, rows: rowsOf(state.worktrees ?? [], activities) }
    },
    stop: () => {
      stopRounds()
      reading.abort()
    }
  }
}

function startPerformance({ worktrees, usage }) {
  let state = { ready: false, error: null, tasks: null }
  const stopRounds = repeat(async () => {
    if (worktrees().length === 0) return
    try {
      const entries = await readAcceptance(worktrees())
      state = { ready: true, error: null, tasks: entries && tasksFrom(entries) }
    } catch (error) {
      state = { ...state, error: error.message }
    }
  }, ACCEPTANCE_EVERY_MS)
  return {
    view: () => {
      const { tokens, questions } = usage()
      return { ready: state.ready, error: state.error, ...performanceOf({ tasks: state.tasks, now: Date.now() }), tokens, questions }
    },
    stop: stopRounds
  }
}

function startRoles(orcaAgents) {
  const roles = createWorkerRoles({ orcaAgents })
  return { ...roles, stop: repeat(roles.refresh, ROLES_EVERY_MS) }
}

function startBots(orcaAgents) {
  const bots = createBotModels({ orcaAgents })
  return { ...bots, stop: repeat(bots.refresh, BOTS_EVERY_MS) }
}

// Orca gives plugins no way to select one chat of a workspace; for a chat its workspace is shown.
async function openSession(orca, worktrees, id) {
  const target = openTarget(worktrees, id)
  if (!target) throw new Error('phiên này không còn trong Orca')
  if (!target.terminalId) return orca.host.call('workspace.open', { workspaceId: target.workspaceId })
  const { focused } = await orca.host.call('terminal.focus', { terminalId: target.terminalId })
  if (!focused) throw new Error('Orca không chuyển được tới terminal của phiên')
  return { opened: true }
}

let running = []

export default async function activate(orca) {
  const cpu = startCpu()
  const host = startQueueAndMachine(orca.storage)
  const logs = startClaudeLogs()
  const sessions = startSessions(logs)
  const performance = startPerformance({ worktrees: sessions.worktrees, usage: logs.usage })
  // One copy, so that both settings sections share the model lists already read.
  const orcaAgents = createOrcaAgents()
  const roles = startRoles(orcaAgents)
  const bots = startBots(orcaAgents)
  running = [cpu, host, sessions, performance, logs, roles, bots]
  orca.panels.handle('room.read', () => {
    const { ready, error, models } = logs.usage()
    return {
      cpu: cpu.view(),
      machine: { ...host.machineView(), advice: cpu.adviceView() },
      sessions: safely(sessions.view, { rows: [] }),
      queue: host.queueView(),
      performance: safely(performance.view, {}),
      models: { ready, error, models },
      roles: roles.view(),
      bots: bots.view()
    }
  })
  orca.panels.handle('roles.agents', () => roles.agents())
  orca.panels.handle('roles.models', (input) => roles.models(input ?? {}))
  orca.panels.handle('roles.preview', (input) => roles.preview(input ?? {}))
  orca.panels.handle('roles.save', (input) => roles.save(input ?? {}))
  orca.panels.handle('bots.agents', () => bots.agents())
  orca.panels.handle('bots.models', (input) => bots.models(input ?? {}))
  orca.panels.handle('bots.save', (input) => bots.save(input ?? {}))
  orca.panels.handle('session.open', ({ id }) => openSession(orca, sessions.worktrees(), id))
  // The hidden item keeps this worker running while the sidebar is closed, so run times are still learned.
  await orca.host.call('statusBar.update', { id: 'keep-alive', visible: false }).catch(() => null)
}

export async function deactivate() {
  await Promise.all(running.map((part) => part.stop()))
}
