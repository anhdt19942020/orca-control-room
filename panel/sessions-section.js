import { durationText, escapeHtml } from './html.js'

const lasting = (words, ms) => (ms === null ? words : `${words} ${durationText(ms)}`)

// Each state has its own sign and words, so it reads without the colour.
const STATES = {
  'needs-you': { sign: '!', text: (row) => lasting('cần bạn · chờ', row.elapsedMs) },
  'failed-checks': { sign: '✕', text: (row) => (row.total ? `${row.failed}/${row.total} kiểm tra lỗi` : 'kiểm tra lỗi') },
  working: { sign: '▶', text: (row) => lasting('đang làm', row.elapsedMs) },
  interrupted: { sign: '–', text: (row) => `bị ngắt ${durationText(row.elapsedMs)} trước` },
  finished: { sign: '✓', text: (row) => `xong ${durationText(row.elapsedMs)} trước` }
}

function rowHtml(row) {
  const { sign, text } = STATES[row.kind]
  const agent = row.agent && row.agent !== 'claude' ? ` · ${escapeHtml(row.agent)}` : ''
  const task = row.task ? `<div class="task" title="${escapeHtml(row.task)}">${escapeHtml(row.task)}</div>` : ''
  return (
    `<li class="${row.kind}"><span class="sign" aria-hidden="true">${sign}</span>` +
    `<div class="line"><b class="project">${escapeHtml(row.project)}</b><span class="branch">${escapeHtml(row.name)}</span></div>` +
    task +
    `<div class="status">${text(row)}${agent}</div></li>`
  )
}

export function sessionsSummary({ ready, rows }) {
  if (!ready) return ''
  const count = (kind) => rows.filter((row) => row.kind === kind).length
  return [
    count('needs-you') > 0 && `<b class="attention">${count('needs-you')} cần bạn</b>`,
    count('failed-checks') > 0 && `${count('failed-checks')} PR lỗi`,
    `${count('working')} đang làm`
  ].filter(Boolean).join(' · ')
}

export const sessionsErrorHtml = ({ error }) => (error ? `Không đọc được phiên: ${escapeHtml(error)}` : '')

export function sessionsListHtml({ ready, error, rows }) {
  if (!ready) return error ? '' : '<p class="note">Đang đọc phiên…</p>'
  if (rows.length === 0) return '<p class="note">Không có phiên nào đang làm hoặc vừa xong trong 1 giờ qua.</p>'
  return `<ul>${rows.map(rowHtml).join('')}</ul>`
}
