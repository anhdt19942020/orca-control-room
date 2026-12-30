import { botsStatusHtml, createBotsEditor } from './bots-section.js'
import { createCpuChart } from './cpu-chart.js'
import { cpuHeadHtml } from './cpu-section.js'
import { queueErrorHtml, queueListHtml, queueSummary } from './host-queue-section.js'
import { escapeHtml, setHtml } from './html.js'
import { machineHtml } from './machine-section.js'
import { modelsErrorHtml, modelsHtml, modelsSummary } from './models-section.js'
import { performanceHtml, performanceSummary } from './performance-section.js'
import { createRolesEditor, rolesStatusHtml } from './roles-section.js'
import { createTabs } from './tabs.js'

const REFRESH_MS = 1000
const REQUEST_TIMEOUT_MS = 10000
// Saving runs a command line more than once.
const SAVE_TIMEOUT_MS = 30000
const FOLDS_KEY = 'panel.sections'
const TAB_KEY = 'panel.tab'

const byId = (id) => document.getElementById(id)
const drawCpu = createCpuChart(byId('cpu-chart'))

let latest = null
let light = false

// Orca can put the name of the plugin and of the request in front of what the worker said.
async function askWorker(name, input) {
  try {
    return await window.orca.plugin.request(name, input, { timeoutMs: SAVE_TIMEOUT_MS })
  } catch (error) {
    throw new Error(error.message.replace(/^.* answered \S+ with \w+: /, ''))
  }
}

const rolesEditor = createRolesEditor({
  container: byId('roles-list'),
  request: askWorker,
  onSaved: () => read()
})

const botsEditor = createBotsEditor({
  container: byId('bots-editor'),
  request: askWorker,
  onSaved: () => read()
})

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

function renderPerformance(performance) {
  byId('performance-section').hidden = !performance
  if (!performance) return
  setHtml(byId('performance-summary'), performanceSummary(performance))
  setHtml(byId('performance-list'), performanceHtml(performance))
}

function renderRoles(roles) {
  byId('roles-section').hidden = !roles
  if (!roles) return
  setHtml(byId('roles-status'), rolesStatusHtml(roles))
  byId('roles-list').hidden = !roles.ready || roles.missing || roles.rows.length === 0
  rolesEditor.update(roles.rows)
}

// An older worker sends no bots.
function renderBots(bots) {
  byId('bots-section').hidden = !bots
  if (!bots) return
  setHtml(byId('bots-status'), botsStatusHtml(bots))
  byId('bots-editor').hidden = !bots.ready || bots.rows.length === 0
  // A failed read must not untick what the person chose.
  if (!bots.error || bots.rows.length > 0) botsEditor.update(bots.rows)
}

function render({ cpu, machine, queue, performance, models, roles, bots }) {
  setHtml(byId('cpu-head'), cpuHeadHtml(cpu, queue.counts))
  setHtml(byId('machine'), machineHtml(machine))
  setHtml(byId('queue-summary'), queueSummary(queue))
  setHtml(byId('queue-error'), queueErrorHtml(queue))
  setHtml(byId('queue-list'), queueListHtml(queue))
  renderPerformance(performance)
  setHtml(byId('models-summary'), modelsSummary(models))
  setHtml(byId('models-error'), modelsErrorHtml(models))
  setHtml(byId('models-list'), modelsHtml(models))
  renderRoles(roles)
  renderBots(bots)
}

// A storage that fails only means that the sections start as the page has them.
async function keepFolds() {
  const folds = [byId('performance'), byId('models')]
  try {
    const answer = await window.orca.storage.get(FOLDS_KEY)
    const saved = answer?.value ?? answer
    folds.forEach((fold) => {
      if (typeof saved?.[fold.id] === 'boolean') fold.open = saved[fold.id]
    })
  } catch (error) {
    console.warn('Panel sections not read:', error.message)
  }
  const save = async () => {
    try {
      await window.orca.storage.set(FOLDS_KEY, Object.fromEntries(folds.map((fold) => [fold.id, fold.open])))
    } catch (error) {
      console.warn('Panel sections not saved:', error.message)
    }
  }
  folds.forEach((fold) => fold.addEventListener('toggle', save))
}

async function read() {
  try {
    latest = await window.orca.plugin.request('room.read', {}, { timeoutMs: REQUEST_TIMEOUT_MS })
    render(latest)
    draw()
  } catch (error) {
    setHtml(byId('cpu-head'), `<p class="error" role="alert">Không đọc được dữ liệu: ${escapeHtml(error.message)}</p>`)
  }
}

async function refresh() {
  await read()
  setTimeout(refresh, REFRESH_MS)
}

window.orca.on('theme', () => setTimeout(() => {
  readTheme()
  draw()
}, 0))
new ResizeObserver(draw).observe(byId('cpu-chart'))
readTheme()
keepFolds()
createTabs({ list: document.querySelector('.tabs'), storage: window.orca.storage, key: TAB_KEY })
refresh()
