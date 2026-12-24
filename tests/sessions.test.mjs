import assert from 'node:assert/strict'
import { test } from 'node:test'
import { knownParts } from '../src/host-snapshot.mjs'
import { waitReason } from '../src/host-queue.mjs'
import { machineView } from '../src/machine.mjs'
import { sessionsFrom } from '../src/sessions.mjs'

const NOW = 1_800_000_000_000
const MINUTE = 60000
const agent = (state, minutesAgo, extra) => ({ state, stateStartedAt: NOW - minutesAgo * MINUTE, agentType: 'claude', prompt: 'việc', ...extra })
const worktree = (repo, agents, linkedPR = null) => ({ repo, displayName: `${repo}-ws`, agents, linkedPR })
const pullRequest = (state, checksStatus, number = 7) => ({ number, state, checksStatus, title: 'Đổi giá', url: `https://x/pull/${number}`, checksSummary: { failed: 1, total: 3 } })

test('what needs a person comes first, then failed checks, working and just finished', () => {
  const rows = sessionsFrom([
    worktree('a', [agent('done', 5), agent('working', 2)]),
    worktree('b', [agent('waiting', 9), agent('blocked', 1)], pullRequest('open', 'failure'))
  ], NOW)
  assert.deepEqual(rows.map((row) => row.kind), ['needs-you', 'needs-you', 'failed-checks', 'working', 'finished'])
  assert.deepEqual(rows[0], { kind: 'needs-you', project: 'b', name: 'b-ws', agent: 'claude', task: 'việc', elapsedMs: MINUTE })
})

test('a session that finished over an hour ago is left out', () => {
  assert.equal(sessionsFrom([worktree('a', [agent('done', 61)])], NOW).length, 0)
  assert.equal(sessionsFrom([worktree('a', [agent('done', 59)]), { repo: 'no-agents' }], NOW).length, 1)
})

test('an interrupted session is not called finished, and a missing time is not made up', () => {
  const [first, second] = sessionsFrom([worktree('a', [agent('done', 5, { interrupted: true }), agent('working', 1, { stateStartedAt: undefined })])], NOW)
  assert.deepEqual([first.kind, first.elapsedMs], ['working', null])
  assert.equal(second.kind, 'interrupted')
})

test('only open pull requests with failed checks count, each once', () => {
  const rows = sessionsFrom([
    worktree('a', [], pullRequest('merged', 'failure', 1)),
    worktree('a', [], pullRequest('open', 'success', 2)),
    worktree('a', [], pullRequest('open', 'failure', 3)),
    worktree('a', [], pullRequest('open', 'failure', 3))
  ], NOW)
  assert.deepEqual(rows, [{ kind: 'failed-checks', project: 'a', name: 'PR #3', task: 'Đổi giá', failed: 1, total: 3 }])
})

test('the task is what the person asked; prompts written by a machine give way to the session title', () => {
  const taskOf = (extra) => sessionsFrom([worktree('a', [agent('working', 1, extra)])], NOW)[0].task
  const activity = { title: 'Sửa giá' }
  assert.equal(taskOf({ prompt: ' đồng ý ', activity }), 'đồng ý')
  assert.equal(taskOf({ prompt: '', activity }), 'Sửa giá')
  assert.equal(taskOf({ prompt: '<task-notification>', activity }), 'Sửa giá')
  assert.equal(taskOf({ prompt: 'You are working inside Orca, a multi-agent IDE.', activity }), 'Sửa giá')
  assert.equal(taskOf({ prompt: null }), '')
  assert.equal(taskOf({ prompt: 'x'.repeat(5000) }).length, 300)
})

const data = { sampled_at: new Date(NOW).toISOString(), disk: { active_pct: 61.4 }, space: [{ path: 'C:\\', free_gb: 149.8, low: false }, { path: 'D:\\', free_gb: 12, low: true }], verdict: 'hold', reasons: ['cpu hold: busy 98%'] }
const snapshot = knownParts(data)

test('memory is always known; the disk only from a fresh snapshot', () => {
  const input = { totalBytes: 32 * 1024 ** 3, freeBytes: 8 * 1024 ** 3, snapshot, now: NOW }
  assert.deepEqual(machineView(input), {
    memory: { usedPercent: 75, freeGb: 8 },
    disk: { activePercent: 61, drives: [{ name: 'C:', freeGb: 149.8, low: false }, { name: 'D:', freeGb: 12, low: true }] }
  })
  assert.equal(machineView({ ...input, now: NOW + 61000 }).disk, null)
  assert.equal(machineView({ ...input, snapshot: null }).disk, null)
})

test('a snapshot in a changed shape costs only what is no longer known', () => {
  const view = (changes) => {
    const known = knownParts({ ...data, ...changes })
    return { disk: machineView({ totalBytes: 2, freeBytes: 1, snapshot: known, now: NOW }).disk, reason: waitReason(known, NOW) }
  }
  assert.equal(view({}).reason, 'CPU bận 98%')
  assert.equal(view({ disk: { active: 5 } }).disk, null)
  assert.equal(view({ disk: null }).disk, null)
  assert.deepEqual(view({ space: {} }).disk.drives, [])
  assert.deepEqual(view({ space: [null, { drive: 'C:' }, data.space[1]] }).disk.drives.map(({ name }) => name), ['D:'])
  assert.equal(view({ reasons: 'cpu hold' }).reason, 'máy đang quá tải')
  assert.equal(view({ reasons: [null, 5] }).reason, 'máy đang quá tải')
  assert.equal(knownParts('text'), null)
  assert.equal(knownParts(undefined), null)
})
