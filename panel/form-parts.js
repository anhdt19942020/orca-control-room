// Small HTML parts that the forms of the settings tab share.
import { escapeHtml } from './html.js'

// `text` and `content` are HTML: the caller escapes what came from outside.
export const note = (text) => `<p class="muted">${text}</p>`
export const failure = (text) => `<p class="error">${text}</p>`

export const radioHtml = (name, value, content) =>
  `<label class="choice"><input type="radio" name="${name}" value="${escapeHtml(value)}"><span>${content}</span></label>`

// Every word of the text is in the id or the label. No words match nothing, so a long pool stays closed.
export function matchingByWords(models, text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return models.filter((model) => {
    const haystack = `${model.id} ${model.label ?? ''}`.toLowerCase()
    return words.every((word) => haystack.includes(word))
  })
}
