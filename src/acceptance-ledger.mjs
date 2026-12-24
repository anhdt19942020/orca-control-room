import { readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'

const GATES = new Set(['verify-gate', 'vibe-run'])
// A date without a time says nothing about the moment.
const HAS_TIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/

// Real path → { stamp, rows }, so an unchanged ledger is read once.
const cache = new Map()

// 'plans/x/plan.md', 'plans/x' and 'x' → 'x'
function planName(plan) {
  const parts = plan.split(/[\\/]/).filter(Boolean)
  const folder = parts.lastIndexOf('plans')
  if (folder >= 0 && parts[folder + 1]) return parts[folder + 1]
  return parts.filter((part) => !part.endsWith('.md')).at(-1) ?? null
}

function rowIn(raw) {
  try {
    const { ts, gate, plan, result, unplanned_waits: waits, acs_pass: met, acs_total: all, acs_conflict: conflict } = JSON.parse(raw)
    if (!GATES.has(gate) || typeof plan !== 'string' || typeof result !== 'string') return null
    if (typeof ts !== 'string' || !HAS_TIME.test(ts)) return null
    const at = Date.parse(ts)
    const name = planName(plan)
    if (!Number.isFinite(at) || !name) return null
    return {
      raw,
      plan: name,
      gate,
      at,
      result,
      criteriaMet: Number.isInteger(all) && all > 0 && met === all && !conflict,
      unplannedWaits: Number.isInteger(waits) && waits >= 0 ? waits : null
    }
  } catch {
    return null
  }
}

async function rowsOf(file) {
  const { mtimeMs, size } = await stat(file)
  const stamp = `${mtimeMs}:${size}`
  const known = cache.get(file)
  if (known?.stamp === stamp) return known.rows
  const text = await readFile(file, 'utf8')
  const rows = text.split('\n').map((line) => rowIn(line.trim())).filter(Boolean)
  cache.set(file, { stamp, rows })
  return rows
}

// → [{ repo, plan, gate, at, result, criteriaMet, unplannedWaits }] from the gate ledgers of the worktrees, or null when
// none of them has a ledger that can be read.
export async function readAcceptance(worktrees) {
  const files = new Set()
  const lines = new Map()
  let isKnown = false
  for (const { repo, path: folder } of worktrees) {
    if (!folder) continue
    // A missing or unreadable ledger adds nothing.
    const file = await realpath(path.join(folder, 'plans', 'gate-outcomes.jsonl')).catch(() => null)
    if (!file || files.has(file)) continue
    files.add(file)
    const rows = await rowsOf(file).catch(() => null)
    if (!rows) continue
    isKnown = true
    for (const { raw, ...row } of rows) {
      lines.set(JSON.stringify([repo, raw]), { repo, ...row })
    }
  }
  return isKnown ? [...lines.values()] : null
}
