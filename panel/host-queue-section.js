import { escapeHtml } from './html.js'

export function durationText(ms) {
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${seconds} giây`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} phút`
  return `${Math.floor(minutes / 60)} giờ ${String(minutes % 60).padStart(2, '0')} phút`
}

function progressHtml(job) {
  if (job.percent === undefined) return ''
  const name = job.estimated ? 'Tiến độ ước tính' : 'Tiến độ'
  return (
    `<div class="bar${job.estimated ? ' estimated' : ''}" role="progressbar" aria-label="${name}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${job.percent}">` +
    `<i style="width:${job.percent}%"></i></div>`
  )
}

function statusText(job) {
  const time = durationText(job.elapsedMs)
  if (job.state === 'waiting') return `đang chờ ${time} · ${escapeHtml(job.reason)}`
  return `đang chạy ${time}`
}

function percentHtml(job) {
  if (job.percent === undefined) return ''
  if (!job.estimated) return `<b class="percent">${job.percent}%</b>`
  return `<b class="percent muted" title="Ước tính theo các lần chạy trước">~${job.percent}%</b>`
}

function jobHtml(job) {
  const branch = job.branch ? `<span class="branch">${escapeHtml(job.branch)}</span>` : ''
  return (
    `<li class="${job.state}">` +
    `<div class="line"><b class="project">${escapeHtml(job.project)}</b>${branch}${percentHtml(job)}</div>` +
    `<div class="command" title="${escapeHtml(job.label)}">${escapeHtml(job.label)}</div>` +
    progressHtml(job) +
    `<div class="status">${statusText(job)}</div>` +
    '</li>'
  )
}

export function queueSummary(queue) {
  if (!queue.ready) return ''
  const count = (state) => queue.jobs.filter((job) => job.state === state).length
  return `${count('running')} đang chạy · ${count('waiting')} đang chờ`
}

export const queueErrorHtml = (queue) => (queue.error ? `Không đọc được hàng chờ: ${escapeHtml(queue.error)}` : '')

export function queueListHtml(queue) {
  if (!queue.ready) return queue.error ? '' : '<p class="note">Đang đọc hàng chờ…</p>'
  if (queue.jobs.length === 0) return '<p class="note">Không có lệnh nào đang chạy hoặc đang chờ.</p>'
  return `<ul>${queue.jobs.map(jobHtml).join('')}</ul>`
}
