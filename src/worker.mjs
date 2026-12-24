import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { cpuLoad } from './cpu.mjs'
import { placeOf } from './git-place.mjs'
import { createProbe } from './host-probe.mjs'
import { createQueueTracker } from './queue-tracker.mjs'

const CPU_EVERY_MS = 1000
const QUEUE_EVERY_MS = 3000
const CHART_POINTS = 60
const DURATIONS_KEY = 'host-queue.durations'

const snapshotFile = path.join(os.homedir(), '.agentkit', 'host', 'status.json')
// A missing or half-written snapshot only means that the reason for a wait is unknown.
const readSnapshot = () => readFile(snapshotFile, 'utf8').then((content) => JSON.parse(content).data).catch(() => null)

const cpuTimes = () => os.cpus().map((cpu) => cpu.times)

function startCpu() {
  let before = cpuTimes()
  let latest = { load: null, chart: [], cores: before.length }
  const timer = setInterval(() => {
    const after = cpuTimes()
    const load = cpuLoad(before, after)
    before = after
    if (!load) return
    latest = { load, chart: [...latest.chart, load.total].slice(-CHART_POINTS), cores: after.length }
  }, CPU_EVERY_MS)
  return { view: () => latest, stop: () => clearInterval(timer) }
}

function startQueue(storage) {
  const probe = createProbe()
  const tracker = createQueueTracker({
    readProcesses: probe.read,
    readSnapshot,
    placeOf,
    logsDir: path.join(os.homedir(), '.claude', 'ledger-test-logs'),
    loadDurations: () => storage.get(DURATIONS_KEY),
    saveDurations: (durations) => storage.set(DURATIONS_KEY, durations),
    report: (message) => console.error(message)
  })
  let timer = null
  let stopped = false
  // Rounds never overlap: on a saturated machine one can last longer than the interval.
  const round = async () => {
    await tracker.refresh()
    if (!stopped) timer = setTimeout(round, QUEUE_EVERY_MS)
  }
  void round()
  const stop = () => {
    stopped = true
    clearTimeout(timer)
    probe.stop()
  }
  return { view: () => tracker.view(Date.now()), stop }
}

let running = []

export default async function activate(orca) {
  const cpu = startCpu()
  const queue = startQueue(orca.storage)
  running = [cpu, queue]
  orca.panels.handle('room.read', () => ({ cpu: cpu.view(), queue: queue.view() }))
  // The hidden item keeps this worker running while the sidebar is closed, so run times are still learned.
  await orca.host.call('statusBar.update', { id: 'keep-alive', visible: false }).catch(() => null)
}

export function deactivate() {
  running.forEach((part) => part.stop())
}
