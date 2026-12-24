// How full the context window of a session is.
import { CONTEXT_LEVELS } from './thresholds.mjs'

const LARGE = 1_000_000
const SMALL = 200_000
// Compaction is measured against the window less the room kept for the answer.
const ANSWER_RESERVE = 20_000

// From the model overview of Anthropic. A model that is not listed there has no known window.
function listedWindow(model) {
  const match = /^claude-(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(model ?? '')
  if (!match) return null
  const [, family, major, minor = '0'] = match
  if (family === 'fable' || family === 'mythos' || Number(major) >= 5) return LARGE
  if (major !== '4') return null
  const version = `${family}-${minor}`
  if (['opus-6', 'opus-7', 'opus-8', 'sonnet-6'].includes(version)) return LARGE
  return ['opus-0', 'opus-1', 'opus-5', 'sonnet-0', 'sonnet-5', 'haiku-5'].includes(version) ? SMALL : null
}

export function contextWindow(model, settings) {
  const listed = listedWindow(model)
  if (listed === null) return null
  return settings.longContext ? listed : SMALL
}

export function contextUse({ tokens, model, compactions, settings }) {
  const window = contextWindow(model, settings)
  if (window === null || !Number.isFinite(tokens)) return null
  const limit = settings.autoCompact ? Math.round(((window - ANSWER_RESERVE) * (settings.autoCompactPercent ?? 100)) / 100) : window
  const percent = Math.round((tokens / limit) * 100)
  const { level } = CONTEXT_LEVELS.find(({ from }) => percent >= from)
  return { percent, level, tokens, limit, window, compactions }
}

// → the settings that decide the limit, from the parsed ~/.claude/settings.json.
export function contextSettings(settingsJson) {
  const env = settingsJson?.env ?? {}
  const percent = Number(env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE)
  return {
    autoCompactPercent: percent > 0 && percent <= 100 ? percent : null,
    autoCompact: settingsJson?.autoCompactEnabled !== false,
    longContext: !['1', 'true'].includes(String(env.CLAUDE_CODE_DISABLE_1M_CONTEXT))
  }
}
