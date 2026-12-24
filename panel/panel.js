import { createCpuChart } from './cpu-chart.js'
import { cpuHeadHtml } from './cpu-section.js'
import { queueErrorHtml, queueListHtml, queueSummary } from './host-queue-section.js'
import { escapeHtml, setHtml } from './html.js'
import { machineHtml } from './machine-section.js'
import { modelsErrorHtml, modelsHtml } from './models-section.js'
import { sessionsErrorHtml, sessionsListHtml, sessionsSummary } from './sessions-section.js'

const REFRESH_MS = 1000
const REQUEST_TIMEOUT_MS = 10000

const byId = (id) => document.getElementById(id)
const drawCpu = createCpuChart(byId('cpu-chart'))

let latest = null
let light = false

// The theme gives any CSS colour, so its brightness is read back from a one-pixel canvas.
function readTheme() {
  const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d')
  context.fillStyle = getComputedStyle(document.body).backgroundColor
  context.fillRect(0, 0, 1, 1)
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data
  light = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5
  document.body.classList.toggle('light', light)
}

function draw() {
  if (latest) drawCpu(latest.cpu.chart, light)
}

function render({ cpu, machine, sessions, queue, models }) {
  setHtml(byId('cpu-head'), cpuHeadHtml(cpu, queue.counts))
  setHtml(byId('machine'), machineHtml(machine))
  setHtml(byId('sessions-summary'), sessionsSummary(sessions))
  setHtml(byId('sessions-error'), sessionsErrorHtml(sessions))
  setHtml(byId('sessions-list'), sessionsListHtml(sessions))
  setHtml(byId('queue-summary'), queueSummary(queue))
  setHtml(byId('queue-error'), queueErrorHtml(queue))
  setHtml(byId('queue-list'), queueListHtml(queue))
  setHtml(byId('models-error'), modelsErrorHtml(models))
  setHtml(byId('models-list'), modelsHtml(models))
}

async function refresh() {
  try {
    latest = await window.orca.plugin.request('room.read', {}, { timeoutMs: REQUEST_TIMEOUT_MS })
    render(latest)
    draw()
  } catch (error) {
    setHtml(byId('cpu-head'), `<p class="error" role="alert">Không đọc được dữ liệu: ${escapeHtml(error.message)}</p>`)
  }
  setTimeout(refresh, REFRESH_MS)
}

window.orca.on('theme', () => setTimeout(() => {
  readTheme()
  draw()
}, 0))
new ResizeObserver(draw).observe(byId('cpu-chart'))
readTheme()
refresh()
