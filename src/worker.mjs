import os from 'node:os'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { cpuLoad } from './cpu.mjs'
import { placeOf } from './git-place.mjs'
import { createProbe } from './host-probe.mjs'
import { readHostSnapshot } from './host-snapshot.mjs'
import { machineView } from './machine.mjs'
import { createQueueTracker } from './queue-tracker.mjs'
import { repeat } from './repeat.mjs'
import { readWorktrees, sessionsFrom } from './sessions.mjs'

const CPU_EVERY_MS = 1000
const QUEUE_EVERY_MS = 3000
const SESSIONS_EVERY_MS = 5000
const CHART_KEPT_MS = 70000
const DURATIONS_KEY = 'host-queue.durations'

const cpuTimes = () => os.cpus().map((cpu) => cpu.times)

function startCpu() {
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
  }, CPU_EVERY_MS)
  return { view: () => latest, stop: () => clearInterval(timer) }
}

// The queue and the machine section share one reading of the host snapshot.
function startQueueAndMachine(storage) {
  const probe = createProbe()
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
    machineView: () => machineView({ totalBytes: os.totalmem(), freeBytes: os.freemem(), snapshot, now: Date.now() }),
    stop: () => {
      stopRounds()
      probe.stop()
    }
  }
}

function startSessions() {
  let state = { worktrees: null, error: null }
  const reading = new AbortController()
  const stopRounds = repeat(async () => {
    try {
      const worktrees = await readWorktrees(reading.signal)
      // Tried here, so an answer in a shape that this code does not know is an error of this section only.
      sessionsFrom(worktrees, Date.now())
      state = { worktrees, error: null }
    } catch (error) {
      state = { ...state, error: error.message }
    }
  }, SESSIONS_EVERY_MS)
  const view = () => ({ ready: state.worktrees !== null, error: state.error, rows: sessionsFrom(state.worktrees ?? [], Date.now()) })
  const stop = () => {
    stopRounds()
    reading.abort()
  }
  return { view, stop }
}

function startModels() {
  let latest = { ready: false, error: null, models: [] }
  const thread = new Worker(new URL('./model-usage-thread.mjs', import.meta.url))
  thread.on('message', (message) => { latest = message })
  thread.on('error', (error) => { latest = { ...latest, error: error.message } })
  return { view: () => latest, stop: () => thread.terminate() }
}

let running = []

export default async function activate(orca) {
  const cpu = startCpu()
  const host = startQueueAndMachine(orca.storage)
  const sessions = startSessions()
  const models = startModels()
  running = [cpu, host, sessions, models]
  orca.panels.handle('room.read', () => ({
    cpu: cpu.view(),
    machine: host.machineView(),
    sessions: sessions.view(),
    queue: host.queueView(),
    models: models.view()
  }))
  // The hidden item keeps this worker running while the sidebar is closed, so run times are still learned.
  await orca.host.call('statusBar.update', { id: 'keep-alive', visible: false }).catch(() => null)
}

export async function deactivate() {
  await Promise.all(running.map((part) => part.stop()))
}
