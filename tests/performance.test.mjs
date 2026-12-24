import assert from 'node:assert/strict'
import { test } from 'node:test'
import { performanceOf, tasksFrom } from '../src/performance.mjs'

const HOUR = 3600000
const NOW = new Date(2026, 11, 24, 12, 0).getTime()

const line = (plan, result, { gate = 'verify-gate', ago = 1, unplannedWaits = null, criteriaMet = false, repo = 'shop' } = {}) =>
  ({ repo, plan, gate, at: NOW - ago * HOUR, result, criteriaMet, unplannedWaits })
// The end of a whole run; one that passed lists its criteria as met.
const run = (plan, result, unplannedWaits, ago = 1) => line(plan, result, { gate: 'vibe-run', unplannedWaits, ago, criteriaMet: result === 'pass' })
const of = (entries) => performanceOf({ tasks: tasksFrom(entries), now: NOW })

test('completed tasks and work done without unplanned help', () => {
  const tasks = tasksFrom([
    ...Array.from({ length: 18 }, (_, i) => run(`alone-${i}`, 'pass', 0)),
    ...Array.from({ length: 2 }, (_, i) => run(`helped-${i}`, 'pass', 1)),
    ...Array.from({ length: 2 }, (_, i) => run(`failed-${i}`, 'blocked', 0))
  ])
  const result = performanceOf({ tasks, now: NOW })
  assert.equal(result.completed, 20)
  assert.deepEqual(result.autonomy, { hit: 18, of: 22, missing: 0 })
  assert.deepEqual(result.firstTry, { hit: 20, of: 22 })
})

test('a run that ended with a pull request but does not list its criteria as met is no accepted task', () => {
  const ended = line('a', 'pass', { gate: 'vibe-run', unplannedWaits: 0 })
  assert.equal(of([line('a', 'blocked', { ago: 2 }), ended]).completed, 0)
  assert.deepEqual(of([line('a', 'pass', { ago: 2 }), ended]).autonomy, { hit: 1, of: 1, missing: 0 })
})

test('without any ledger nothing is known, not even that nothing was completed', () => {
  assert.equal(performanceOf({ tasks: null, now: NOW }).completed, null)
})

test('nothing gives zeros and no mean', () => {
  assert.deepEqual(of([]), {
    completed: 0, open: 0, firstTry: { hit: 0, of: 0 }, mean: null, autonomy: { hit: 0, of: 0, missing: 0 }
  })
})

test('the window starts just after 24 hours ago', () => {
  assert.equal(of([run('a', 'pass', 0, 24)]).completed, 0)
  assert.equal(of([run('a', 'pass', 0, 23.999)]).completed, 1)
  assert.equal(of([run('a', 'pass', 0, -1)]).completed, 0)
})

test('a long task that just finished uses its whole history', () => {
  const result = of([line('261222-1200-long', 'blocked', { ago: 40 }), line('261222-1200-long', 'pass')])
  assert.equal(result.completed, 1)
  assert.deepEqual(result.firstTry, { hit: 0, of: 1 })
  assert.deepEqual(result.mean, { ms: 47 * HOUR, of: 1 })
})

test('the same task counts once, per repository', () => {
  const entries = [run('a', 'pass', 0), run('a', 'pass', 0), line('a', 'pass', { repo: 'blog' })]
  assert.equal(of(entries).completed, 2)
  const tasks = tasksFrom(entries)
  assert.equal(performanceOf({ tasks: [...tasks, ...tasks], now: NOW }).completed, 2)
})

test('a block reopens a task and an ended run fails it', () => {
  const [reopened, failed] = tasksFrom([
    line('a', 'pass', { ago: 3 }), line('a', 'blocked'),
    line('b', 'pass', { ago: 3 }), run('b', 'blocked', 0)
  ])
  assert.equal(reopened.outcome, 'open')
  assert.equal(reopened.finishedAt, null)
  assert.equal(failed.outcome, 'failed')
  assert.equal(failed.finishedAt, NOW - HOUR)
  const result = of([line('a', 'blocked')])
  assert.deepEqual([result.completed, result.open], [0, 1])
})

test('a pass after a revision is no first try, and a waived or skipped check is no attempt', () => {
  const [revised] = tasksFrom([line('a', 'pass_after_revision')])
  assert.deepEqual(revised.attempts.map((attempt) => attempt.passed), [false, true])
  for (const result of ['override', 'skipped']) {
    const [waived] = tasksFrom([line('a', result)])
    assert.deepEqual([waived.outcome, waived.attempts.length], ['open', 0], result)
    assert.equal(tasksFrom([line('a', 'pass', { ago: 2 }), line('a', result)])[0].outcome, 'passed', result)
  }
})

test('missing data never becomes a good result', () => {
  const result = of([line('a', 'pass'), run('b', 'pass', null)])
  assert.deepEqual(result.autonomy, { hit: 0, of: 0, missing: 2 })
  assert.equal(result.mean, null)
  assert.equal(tasksFrom([run('a', 'blocked', null, 2), run('a', 'pass', 0)])[0].unplannedHelp, null)
  assert.equal(tasksFrom([run('a', 'blocked', 2, 2), run('a', 'pass', 1)])[0].unplannedHelp, 3)
})

test('a start time comes from the plan name, unless it is after the end', () => {
  const [named] = tasksFrom([line('261224-1000-a', 'pass')])
  assert.equal(named.startedAt, new Date(2026, 11, 24, 10, 0).getTime())
  assert.equal(tasksFrom([line('261224-2300-a', 'pass')])[0].startedAt, null)
  assert.equal(tasksFrom([line('261399-1000-a', 'pass')])[0].startedAt, null)
})

test('a cancelled task is ignored', () => {
  const tasks = [{ id: 'x', startedAt: null, finishedAt: NOW, outcome: 'cancelled', attempts: [{ at: NOW, passed: true }], unplannedHelp: 0 }]
  assert.deepEqual(performanceOf({ tasks, now: NOW }), of([]))
})
