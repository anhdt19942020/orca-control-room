import { drawChart } from './cpu-chart.js'
import { cpuHeadHtml } from './cpu-section.js'
import { queueErrorHtml, queueListHtml, queueSummary } from './host-queue-section.js'
import { escapeHtml, setHtml } from './html.js'

const REFRESH_MS = 1000
const REQUEST_TIMEOUT_MS = 10000

const byId = (id) => document.getElementById(id)
const head = byId('cpu-head')
const chart = byId('cpu-chart')

let latest = null
let colors = null

// Any CSS colour as #rrggbb, read back from a one-pixel canvas.
function hexOf(color, fallback) {
  const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d')
  context.fillStyle = fallback
  context.fillStyle = color || fallback
  context.fillRect(0, 0, 1, 1)
  const [r, g, b] = context.getImageData(0, 0, 1, 1).data
  return `#${[r, g, b].map((part) => part.toString(16).padStart(2, '0')).join('')}`
}

function readColors() {
  const style = getComputedStyle(document.body)
  const read = (name, fallback) => hexOf(style.getPropertyValue(name).trim(), fallback)
  const background = read('--orca-background', '#000000')
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(background.slice(at, at + 2), 16))
  const light = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5
  document.body.classList.toggle('light', light)
  return { background, light, border: read('--orca-border', '#1f1f1f'), muted: read('--orca-muted-foreground', '#a3a3a3') }
}

function draw() {
  colors ??= readColors()
  if (latest) drawChart(chart, latest.cpu.chart, colors)
}

function render() {
  setHtml(head, cpuHeadHtml(latest.cpu, latest.queue.counts))
  setHtml(byId('queue-summary'), queueSummary(latest.queue))
  setHtml(byId('queue-error'), queueErrorHtml(latest.queue))
  setHtml(byId('queue-list'), queueListHtml(latest.queue))
  draw()
}

async function refresh() {
  try {
    latest = await window.orca.plugin.request('room.read', {}, { timeoutMs: REQUEST_TIMEOUT_MS })
    render()
  } catch (error) {
    setHtml(head, `<p class="error" role="alert">Không đọc được dữ liệu: ${escapeHtml(error.message)}</p>`)
  }
  setTimeout(refresh, REFRESH_MS)
}

window.orca.on('theme', () => setTimeout(() => {
  colors = readColors()
  draw()
}, 0))
new ResizeObserver(draw).observe(chart)
refresh()
