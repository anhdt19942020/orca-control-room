import { PERFORMANCE } from './thresholds.mjs'

// The plan folder name starts with its creation time: yyMMdd-HHmm-…
function createdAt(plan) {
  const match = /^(\d{2})(\d{2})(\d{2})-(\d{2})(\d{2})-/.exec(plan)
  if (!match) return null
  const [year, month, day, hour, minute] = match.slice(1).map(Number)
  const date = new Date(2000 + year, month - 1, day, hour, minute)
  const real = date.getMonth() === month - 1 && date.getDate() === day && hour < 24 && minute < 60
  return real ? date.getTime() : null
}

// A check that was waived or skipped judged nothing. A run ends with a pull request, which proves nothing by itself:
// it is an acceptance only when it lists its criteria as met.
const judgesNothing = ({ gate, result, criteriaMet }) =>
  result === 'override' || result === 'skipped' || (gate === 'vibe-run' && result === 'pass' && !criteriaMet)

function attemptsOf({ at, result }) {
  if (result === 'pass_after_revision') return [{ at, passed: false }, { at, passed: true }]
  return [{ at, passed: result === 'pass' }]
}

// → how often a person had to step in outside the approvals of the workflow; null when a run does not tell.
function helpOf(lines) {
  const waits = lines.filter((line) => line.gate === 'vibe-run').map((line) => line.unplannedWaits)
  return waits.length === 0 || waits.includes(null) ? null : waits.reduce((sum, wait) => sum + wait, 0)
}

function taskOf(id, lines) {
  const ordered = [...lines].sort((a, b) => a.at - b.at)
  const judged = ordered.filter((line) => !judgesNothing(line))
  const attempts = judged.flatMap(attemptsOf)
  const last = judged.at(-1)
  const passed = attempts.at(-1)?.passed === true
  // A run that ended without passing has failed; a check that blocked leaves the work open.
  const outcome = passed ? 'passed' : last?.gate === 'vibe-run' ? 'failed' : 'open'
  const finishedAt = outcome === 'open' ? null : last.at
  const created = createdAt(ordered[0].plan)
  const startedAt = created !== null && finishedAt !== null && created > finishedAt ? null : created
  return { id, startedAt, finishedAt, outcome, attempts, unplannedHelp: helpOf(ordered) }
}

export function tasksFrom(entries) {
  const byTask = Map.groupBy(entries, (entry) => `${entry.repo}/${entry.plan}`)
  return [...byTask].map(([id, lines]) => taskOf(id, lines))
}

// `tasks` is null when no ledger can be read; then nothing is known, not even that nothing was completed.
export function performanceOf({ tasks: known, now }) {
  const tasks = known ?? []
  const recent = (at) => at > now - PERFORMANCE.windowMs && at <= now
  const unique = [...new Map(tasks.map((task) => [task.id, task])).values()]
  const finished = unique.filter((task) => (task.outcome === 'passed' || task.outcome === 'failed') && recent(task.finishedAt))
  const completed = finished.filter((task) => task.outcome === 'passed')
  const checked = finished.filter((task) => task.attempts.length > 0)
  const timed = completed.filter((task) => task.startedAt !== null)
  const judged = finished.filter((task) => task.unplannedHelp !== null)
  const alone = judged.filter((task) => task.outcome === 'passed' && task.unplannedHelp === 0)
  const open = unique.filter((task) => task.outcome === 'open' && task.attempts.some((attempt) => recent(attempt.at))).length
  const spent = timed.reduce((sum, task) => sum + task.finishedAt - task.startedAt, 0)
  return {
    completed: known ? completed.length : null,
    open,
    firstTry: { hit: checked.filter((task) => task.attempts[0].passed).length, of: checked.length },
    mean: timed.length > 0 ? { ms: spent / timed.length, of: timed.length } : null,
    autonomy: { hit: alone.length, of: judged.length, missing: finished.length - judged.length }
  }
}
