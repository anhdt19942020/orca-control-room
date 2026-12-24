const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ENTITIES[char])

// Same content is left alone, so a tooltip or a text selection survives the next refresh.
export function setHtml(element, html) {
  if (element.renderedHtml === html) return
  element.renderedHtml = html
  element.innerHTML = html
}
