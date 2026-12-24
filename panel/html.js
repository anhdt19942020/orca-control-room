const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ENTITIES[char])

export function durationText(ms) {
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${seconds} giây`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} phút`
  return `${Math.floor(minutes / 60)} giờ ${String(minutes % 60).padStart(2, '0')} phút`
}

// Same content is left alone, so a tooltip or a text selection survives the next refresh.
export function setHtml(element, html) {
  if (element.renderedHtml === html) return
  element.renderedHtml = html
  element.innerHTML = html
}

const COUNT_UNITS = [
  { from: 999.95e6, size: 1e9, word: 'tỷ', digits: 1 },
  { from: 999500, size: 1e6, word: 'triệu', digits: 1 },
  { from: 1000, size: 1e3, word: 'nghìn', digits: 0 }
]

export function tokensText(count) {
  const unit = COUNT_UNITS.find(({ from }) => count >= from)
  if (!unit) return String(Math.round(count))
  return `${(count / unit.size).toLocaleString('vi-VN', { maximumFractionDigits: unit.digits })} ${unit.word}`
}
