// Turns a reading of the process table into the list of commands behind `ak host gate`.
// The gate records its queue nowhere, so its child process is the signal: it starts the command only after the wait.

import { createHash } from 'node:crypto'
import { isFresh } from './host-snapshot.mjs'

export const MIN_RECORDED_MS = 3000
const KEPT_DURATIONS = 5
const KEPT_COMMANDS = 200
const ESTIMATE_CAP = 95
const REAL_CAP = 99

// The child of a waiting gate, if any, is only its console host.
const isConsoleHost = (row) => /^conhost\.exe$/i.test(row.name)

const baseName = (file) => file.split(/[\\/]/).filter(Boolean).pop() ?? file

const wordsOf = (command) => (command.match(/"[^"]*"|\S+/g) ?? []).map((word) => word.replace(/^"(.*)"$/, '$1'))

export const gatedWords = (command) => {
  const words = wordsOf(command)
  const separator = words.indexOf('--')
  return separator < 0 ? [] : words.slice(separator + 1)
}

// Only known Mac roots, because `/repos/o/r` of `gh api` and `/p:Name=x` of msbuild are not files.
const isFullPath = (word) => /^([A-Za-z]:[\\/]|\/(Users|Volumes|opt|usr|bin|private)\/)/.test(word)

// `node C:/a/b/run.cjs --repo .` reads as `node run.cjs --repo .`.
export function commandLabel(command) {
  const words = gatedWords(command).map((word) => (isFullPath(word) ? baseName(word) : word))
  if (words.length === 0) return 'ak host gate'
  return [words[0].replace(/\.exe$/i, ''), ...words.slice(1)].join(' ')
}

// → { pid, startedAt } of a running ledger-test-run under the gate, or null.
function ledgerRunIn(rows) {
  const run = rows.find((row) => /^node(\.exe)?$/i.test(row.name) && row.command.includes('ledger-test-run.cjs'))
  return run ? { pid: run.pid, startedAt: run.startedAt } : null
}

function descendantsOf(gate, rows) {
  // Windows reuses process ids, so a real child never starts before its parent.
  const childrenOf = (parent) => rows.filter((row) => row.parent === parent.pid && row.pid !== parent.pid && row.startedAt >= parent.startedAt)
  const found = []
  const pending = [gate]
  while (pending.length > 0) {
    const children = childrenOf(pending.shift()).filter((row) => !found.includes(row))
    found.push(...children)
    pending.push(...children)
  }
  return found
}

export function isGate(row) {
  const [, group, action] = wordsOf(row.command)
  return /^ak(\.exe)?$/i.test(row.name) && group === 'host' && action === 'gate'
}

// → [{ id, folder, label, state, since, ledgerRun }], running first, then the longest wait.
export function jobsFrom(rows) {
  return rows
    .filter(isGate)
    .map((gate) => {
      const below = descendantsOf(gate, rows)
      const started = below.find((row) => row.parent === gate.pid && !isConsoleHost(row))
      return {
        id: `${gate.pid}-${gate.startedAt}`,
        folder: gate.folder ?? null,
        label: commandLabel(gate.command),
        state: started ? 'running' : 'waiting',
        since: started ? started.startedAt : gate.startedAt,
        ledgerRun: ledgerRunIn(below)
      }
    })
    .sort((a, b) => a.state.localeCompare(b.state) || a.since - b.since)
}

// The last `[12/40] ok   name` line of a test log. The status word keeps out other counters such as `[1/4] Resolving`.
export function loggedPercent(log) {
  const last = [...log.matchAll(/^\[(\d+)\/(\d+)\] (?:ok|FAIL|SKIP)\b/gm)].pop()
  if (!last) return null
  const [done, all] = [Number(last[1]), Number(last[2])]
  if (all === 0 || done > all) return null
  return Math.min(REAL_CAP, Math.round((done / all) * 100))
}

export function estimatedPercent(durations, elapsedMs) {
  if (!durations || durations.length === 0) return null
  const sorted = [...durations].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  return Math.min(ESTIMATE_CAP, Math.max(0, Math.round((elapsedMs / median) * 100)))
}

// Hashed, because a command line can carry a password and this key is written to disk.
export const historyKey = (project, label) => createHash('sha256').update(`${project}\n${label}`).digest('hex').slice(0, 16)

// The most recently used commands are kept; the oldest fall off.
export function withDuration(history, key, durationMs) {
  const { [key]: earlier = [], ...others } = history
  const kept = Object.entries(others).slice(-(KEPT_COMMANDS - 1))
  return { ...Object.fromEntries(kept), [key]: [...earlier, durationMs].slice(-KEPT_DURATIONS) }
}

const REASONS = [
  { pattern: /^cpu \w+: busy (\d+)%/, words: (busy) => `CPU bận ${busy}%` },
  { pattern: /^memory \w+: used (\d+)%/, words: (used) => `RAM đã dùng ${used}%` },
  { pattern: /^disk \w+: active (\d+)% latency (\d+) ms/, words: (active, latency) => `ổ đĩa bận ${active}%, trễ ${latency} ms` },
  { pattern: /^space clean: (\S+) has ([\d.]+) GB free/, words: (drive, free) => `ổ ${drive} chỉ còn ${free} GB` }
]

// A wording that a later version of ak adds is shown as it is.
function inVietnamese(reason) {
  const known = REASONS.find(({ pattern }) => pattern.test(reason))
  return known ? known.words(...known.pattern.exec(reason).slice(1)) : reason
}

// Why gates wait now, from the snapshot of `ak host watch`. A gate sleeps up to a minute between checks,
// so it can still wait after the machine has recovered.
export function waitReason(snapshot, now) {
  if (!isFresh(snapshot, now)) return 'chưa rõ lý do'
  if (snapshot.verdict === 'go' || snapshot.verdict === 'throttle') return 'máy đã rảnh, sắp chạy'
  if (snapshot.verdict !== 'hold' && snapshot.verdict !== 'clean') return 'chưa rõ lý do'
  const blocking = snapshot.reasons.filter((reason) => /\b(?:hold|clean)\b/.test(reason))
  return blocking.length > 0 ? blocking.map(inVietnamese).join(', ') : 'máy đang quá tải'
}
