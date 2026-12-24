import { escapeHtml } from './html.js'

const MINUTE = 60000
const HOUR = 60 * MINUTE
const IDLE_SHOWN_MS = 2 * MINUTE

export function ageText(ms) {
  // Seconds would change the row on every refresh, and a click that lands on a changing row is lost.
  if (ms < MINUTE) return 'dưới 1 phút'
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)} phút`
  if (ms < 48 * HOUR) return `${Math.floor(ms / HOUR)} giờ`
  return `${Math.floor(ms / (24 * HOUR))} ngày`
}

const plain = (age) => age
const ago = (age) => `${age} trước`

// In the order of the list. Each group has its own sign and words, so it reads without the colour.
export const GROUPS = {
  'needs-you': { sign: '!', state: 'cần bạn', filter: 'cần bạn', time: (age) => `chờ ${age}` },
  failed: { sign: '✕', state: 'lỗi', filter: 'lỗi', time: ago },
  warning: { sign: '▲', state: 'cảnh báo', filter: 'cảnh báo', time: plain },
  review: { sign: '◆', state: 'chờ review', filter: 'chờ review', time: ago },
  working: { sign: '▶', state: 'đang làm', filter: 'chạy', time: plain },
  interrupted: { sign: '–', state: 'bị ngắt', filter: 'bị ngắt', time: ago },
  disconnected: { sign: '?', state: 'mất kết nối', filter: 'mất kết nối', time: plain },
  done: { sign: '✓', state: 'đã xong', filter: 'xong', time: ago }
}

const span = (text, name = '', title = '') =>
  `<span${name ? ` class="${name}"` : ''}${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(text)}</span>`

const stepName = (step) => (step === 'Chạy test' ? 'testing' : '')

function stateFacts({ group, step, isRunning }) {
  const doing = step ?? (isRunning && group !== 'needs-you' ? GROUPS.working.state : null)
  if (group === 'working') return [span(doing, stepName(step) || 'state')]
  return [span(GROUPS[group].state, 'state'), group !== 'disconnected' && doing && span(doing, stepName(step))]
}

// The main line of a row in the warning group already says its first warning.
function extraWarning({ group, warnings }) {
  const warning = warnings[group === 'warning' ? 1 : 0]
  return warning && span(warning.text, 'extra', warning.detail)
}

function contextFact(context) {
  if (!context || context.percent === null) return null
  const { percent, level, tokens, limit, window: size, compactions } = context
  const number = (value) => value.toLocaleString('vi-VN')
  const title = [
    tokens !== null && limit !== null && `${number(tokens)} / ${number(limit)} token`,
    limit !== null && limit !== size && `tự nén ở ${number(limit)}`,
    size !== null && `cửa sổ ${number(size)}`,
    compactions > 0 && `đã nén ${compactions} lần`
  ].filter(Boolean).join(' · ')
  return span(`Ctx ${percent}%`, `context ${escapeHtml(level)}`, title)
}

function editsFact({ group, edits }) {
  if (!edits) return null
  if (group === 'review') return span(`${edits.files} file`)
  return span(`+${edits.added} −${edits.removed}`, '', `${edits.files} file, do phiên này ghi bằng công cụ sửa file`)
}

function idleFact({ group, idleMs }) {
  const silent = group === 'warning' || group === 'disconnected'
  const quiet = group === 'working' && idleMs >= IDLE_SHOWN_MS
  if (idleMs === null || !(silent || quiet)) return null
  return span(`hoạt động cuối ${ageText(idleMs)} trước`)
}

// Least important last: a short line is cut at its end.
const factsOf = (row) => [
  ...stateFacts(row),
  extraWarning(row),
  row.tests && span(`${row.tests.passed}/${row.tests.total} đạt`),
  contextFact(row.context),
  editsFact(row),
  row.agent && row.agent !== 'claude' && span(row.agent),
  idleFact(row),
  row.model && span(row.model)
].filter(Boolean)

const isHttps = (url) => URL.parse(url ?? '')?.protocol === 'https:'

// One action at most, and only with somewhere to go.
function actionOf({ group, pull, canOpen }) {
  if (group === 'needs-you' && canOpen) return { text: 'Trả lời ↗' }
  if (!pull || !isHttps(pull.url)) return null
  const page = (path) => `${pull.url.replace(/\/$/, '')}/${path}`
  if (pull.failed > 0) return { text: 'Xem kiểm tra ↗', url: page('checks') }
  if (group === 'review' && pull.state === 'open') return { text: 'Xem diff ↗', url: page('files') }
  return null
}

const actionHtml = (action) =>
  action
    ? `<button type="button" class="row-act" data-control="act"${action.url ? ` data-url="${escapeHtml(action.url)}"` : ''}>${action.text}</button>`
    : ''

export function rowHtml(row) {
  const { sign, time: timeOfGroup } = GROUPS[row.group]
  // A session with a failing pull request can still be at work.
  const time = row.isRunning && row.group === 'failed' ? plain : timeOfGroup
  const details = row.warnings.map((warning) => warning.detail)
  const title = (lines) => (lines.length > 0 ? ` title="${escapeHtml(lines.join('\n'))}"` : '')
  const top =
    `<b class="row-project">${escapeHtml(row.project)}</b>` +
    `<span class="row-label">${escapeHtml(row.label ?? '')}</span>` +
    `<span class="row-time">${row.elapsedMs === null ? '' : time(ageText(row.elapsedMs))}</span>`
  const head = row.canOpen
    ? `<button type="button" class="row-top row-open" data-control="open"${title(['Mở phiên', ...details])}>${top}</button>`
    : `<div class="row-top">${top}</div>`
  return (
    `<li class="session-row ${row.group}"${row.canOpen ? ' data-open' : ''}${title(details)}>` +
    `<span class="row-sign" aria-hidden="true">${sign}</span>` +
    head +
    `<div class="row-main" title="${escapeHtml(row.full ?? row.main ?? '')}">${escapeHtml(row.main ?? '')}</div>` +
    `<div class="row-meta">${actionHtml(actionOf(row))}<span class="row-facts">${factsOf(row).join(' · ')}</span></div>` +
    '</li>'
  )
}

// A filter whose group is gone clears itself.
export const activeFilter = (rows, filter) => (rows.some((row) => row.group === filter) ? filter : null)

export const visibleRows = (rows, filter) => (filter ? rows.filter((row) => row.group === filter) : rows)

export const filterItems = (rows, filter) =>
  Object.entries(GROUPS)
    .map(([group, words]) => ({ group, words, count: visibleRows(rows, group).length }))
    .filter(({ count }) => count > 0)
    .map(({ group, words, count }) => ({
      id: group,
      html: `<li class="${group}"><button type="button" data-control="filter" aria-pressed="${group === filter}">${count} ${words.filter}</button></li>`
    }))

function createItem({ id, html }) {
  const template = document.createElement('template')
  template.innerHTML = html
  const node = template.content.firstElementChild
  node.dataset.key = id
  node.renderedHtml = html
  return node
}

// Items are matched by id: an unchanged one is left alone, and focus stays on the same control of the same item.
export function renderKeyed(list, items) {
  const focused = list.contains(document.activeElement) ? document.activeElement : null
  const focus = focused && {
    key: focused.closest('li').dataset.key,
    control: focused.dataset.control,
    focusVisible: focused.matches(':focus-visible')
  }
  const kept = new Set(items.map((item) => item.id))
  const old = new Map([...list.children].map((node) => [node.dataset.key, node]))
  old.forEach((node, key) => kept.has(key) || node.remove())
  items.forEach((item, index) => {
    const before = old.get(item.id)
    const node = before?.renderedHtml === item.html ? before : createItem(item)
    if (before && before !== node) before.replaceWith(node)
    if (list.children[index] !== node) list.insertBefore(node, list.children[index] ?? null)
  })
  if (!focus || document.activeElement === focused) return
  const item = [...list.children].find((node) => node.dataset.key === focus.key)
  item?.querySelector(`[data-control="${focus.control}"]`)?.focus({ preventScroll: true, focusVisible: focus.focusVisible })
}

export const renderRows = (list, rows) => renderKeyed(list, rows.map((row) => ({ id: row.id, html: rowHtml(row) })))
