import { escapeHtml } from './html.js'

export function sessionsSummary({ ready, rows }) {
  if (!ready) return ''
  const sessions = rows.filter((row) => row.isSession).length
  const pulls = rows.length - sessions
  return [`${sessions} phiên`, pulls > 0 && `${pulls} PR`].filter(Boolean).join(' · ')
}

export const sessionsErrorHtml = ({ error, detailsError }, openError = null) =>
  [
    error && `Không đọc được phiên: ${escapeHtml(error)}`,
    detailsError && `Mất kết nối với nhật ký phiên, chưa kiểm tra được phiên kẹt và lỗi lặp: ${escapeHtml(detailsError)}`,
    openError && `Không mở được: ${escapeHtml(openError)}`
  ]
    .filter(Boolean)
    .join('<br>')

export function sessionsNoteHtml({ ready, error, rows }) {
  if (!ready) return error ? '' : '<p class="note">Đang đọc phiên…</p>'
  return rows.length === 0 ? '<p class="note">Không có phiên nào cần để ý.</p>' : ''
}
