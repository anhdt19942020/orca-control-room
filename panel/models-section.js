import { escapeHtml } from './html.js'

const modelHtml = ({ name, percent, messages }) =>
  `<li title="${messages.toLocaleString('vi-VN')} lượt trả lời"><span>${escapeHtml(name)}</span>` +
  `<div class="bar" role="meter" aria-label="${escapeHtml(name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><i style="width:${percent}%"></i></div>` +
  `<b>${percent}%</b></li>`

export function modelsSummary({ ready, models }) {
  if (!ready || models.length === 0) return ''
  const top = models.reduce((best, model) => (model.percent > best.percent ? model : best))
  return `${escapeHtml(top.name)} ${top.percent}%`
}

export const modelsErrorHtml = ({ error }) => (error ? `Không đọc được nhật ký Claude: ${escapeHtml(error)}` : '')

export function modelsHtml({ ready, error, models }) {
  if (!ready) return error ? '' : '<p class="note">Đang đọc nhật ký Claude…</p>'
  if (models.length === 0) return error ? '' : '<p class="note">Claude chưa trả lời lần nào trong 24 giờ qua.</p>'
  return `<ul>${models.map(modelHtml).join('')}</ul>`
}
