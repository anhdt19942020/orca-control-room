import assert from 'node:assert/strict'
import { test } from 'node:test'
import { knownParts } from '../src/host-snapshot.mjs'
import { waitReason } from '../src/host-queue.mjs'
import { machineView } from '../src/machine.mjs'
import { openTarget, sessionsFrom } from '../src/sessions.mjs'

const NOW = 1_800_000_000_000
const MINUTE = 60000
let nextPane = 0
const agent = (state, minutesAgo, extra) => {
  nextPane += 1
  return { paneKey: 'p' + nextPane, orcaSessionId: 's' + nextPane, address: 'term_' + nextPane, state, stateStartedAt: NOW - minutesAgo * MINUTE, agentType: 'claude', prompt: 'việc', ...extra }
}
const worktree = (repo, agents, linkedPR = null, extra = {}) => ({ worktreeId: repo + '-id', repo, displayName: repo + '-ws', path: '/w/' + repo, agents, linkedPR, ...extra })
const pullRequest = (state, checksStatus, number = 7) => ({ number, state, checksStatus, title: 'Đổi giá', url: 'https://x/pull/' + number, checksSummary: { failed: checksStatus === 'failure' ? 1 : 0, total: 2 } })
const activity = (extra) => ({ context: null, leaseUntil: NOW + 20000, model: null, lastProgressAt: NOW - MINUTE, thinkingSince: null, running: null, question: null, activity: null, step: null, tests: null, edits: null, writes: [], repeatedError: null, ...extra })
const rowsOf = (worktrees, activities) => sessionsFrom({ worktrees, activities: activities && new Map(Object.entries(activities)), now: NOW })
const rowOf = (one, entry) => rowsOf([worktree('a', [one])], entry && { [one.orcaSessionId]: activity(entry) })[0]

test('groups come in the order of what needs a look', () => {
  const stuck = agent('working', 20)
  const rows = rowsOf([
    worktree('a', [agent('done', 5), agent('done', 5, { interrupted: true }), agent('working', 2), agent('done', 5, { activity: { unread: true } })]),
    worktree('b', [agent('waiting', 9), stuck, agent('done', 5, { mainAgent: { outcome: 'failure' } })])
  ], { [stuck.orcaSessionId]: activity({ lastProgressAt: NOW - 8 * MINUTE }) })
  assert.deepEqual(rows.map((row) => row.group), ['needs-you', 'failed', 'warning', 'review', 'working', 'interrupted', 'done'])
})

test('the longest wait comes first, then the session leaves the group when it is answered', () => {
  const first = agent('waiting', 2)
  const second = agent('waiting', 30)
  const activities = { [second.orcaSessionId]: activity({ question: { text: 'Đổi database?', askedAt: NOW - 12 * MINUTE } }) }
  const rows = rowsOf([worktree('a', [first, second])], activities)
  assert.deepEqual(rows.map((row) => [row.id, row.group, row.elapsedMs]), [[second.paneKey, 'needs-you', 12 * MINUTE], [first.paneKey, 'needs-you', 2 * MINUTE]])
  assert.equal(rows[0].main, 'Đổi database?')
  assert.deepEqual(openTarget([worktree('a', [first, second])], second.paneKey), { workspaceId: 'a-id', terminalId: second.address })
  assert.equal(rowsOf([worktree('a', [{ ...second, state: 'working' }])])[0].group, 'working')
})

test('a waiting session says what it waits for', () => {
  const waiting = agent('blocked', 1, { lastAssistantMessage: 'Đã sửa. Bạn muốn chạy tiếp không?' })
  assert.equal(rowOf(waiting).main, 'Bạn muốn chạy tiếp không?')
  assert.equal(rowOf(waiting, { awaiting: 'Xóa thư mục' }).main, 'Cần cấp quyền: Xóa thư mục')
  assert.equal(rowOf({ ...waiting, lastAssistantMessage: '' }).main, 'việc')
})

test('a working row shows what the session does and the figures of its log', () => {
  const figures = { activity: 'Chạy unit test', step: 'Chạy test', tests: { passed: 42, total: 48 }, edits: { added: 3, removed: 1, files: 1 }, model: 'Opus 5.6', context: { percent: 32 } }
  const row = rowOf(agent('working', 3), figures)
  assert.deepEqual([row.group, row.main, row.step, row.tests, row.edits, row.model, row.context, row.idleMs, row.elapsedMs],
    ['working', 'Chạy unit test', 'Chạy test', figures.tests, figures.edits, 'Opus 5.6', figures.context, MINUTE, 3 * MINUTE])
})

test('without a log the figures are unknown, not zero', () => {
  const row = rowOf(agent('working', 3))
  assert.deepEqual([row.main, row.step, row.context, row.tests, row.edits, row.model, row.idleMs], ['việc', null, null, null, null, null, null])
})

test('a session that waits for a background command names it', () => {
  const monitoring = agent('working', 3, { workingMode: 'monitoring', children: [{ state: 'working', description: 'Chờ CI' }] })
  const row = rowOf(monitoring, { activity: 'Đọc a', lastProgressAt: NOW - 20 * MINUTE })
  assert.deepEqual([row.group, row.step, row.main, row.warnings], ['working', 'Chờ lệnh nền', 'Chờ CI', []])
})

test('a warning takes the second line and keeps the detail and the task', () => {
  const row = rowOf(agent('working', 3), { repeatedError: { count: 3, operation: 'Bash x', error: 'boom' } })
  assert.deepEqual([row.group, row.main, row.full], ['warning', 'Cùng lỗi 3 lần liên tiếp', 'Cùng lỗi 3 lần liên tiếp\nBash x: boom\nviệc'])
})

test('a lost connection is its own group', () => {
  assert.equal(rowOf(agent('working', 30), { leaseUntil: NOW - 5 * MINUTE, lastProgressAt: NOW - 8 * MINUTE }).group, 'disconnected')
})

test('two sessions writing one file are both warned until one is done', () => {
  const [first, second] = [agent('working', 1), agent('working', 2)]
  const writes = activity({ writes: [{ file: '/w/a/x.js', at: NOW - MINUTE, ranges: [] }] })
  const activities = { [first.orcaSessionId]: writes, [second.orcaSessionId]: writes }
  assert.deepEqual(rowsOf([worktree('a', [first, second])], activities).map((row) => row.warnings[0]?.kind), ['overlap', 'overlap'])
  assert.deepEqual(rowsOf([worktree('a', [first, { ...second, state: 'done' }])], activities).map((row) => row.warnings.length), [0, 0])
})

test('finished sessions: failed and unread stay a day, seen ones an hour', () => {
  const groupOf = (minutes, extra) => rowOf(agent('done', minutes, extra))?.group
  assert.deepEqual([groupOf(59), groupOf(61)], ['done', undefined])
  assert.deepEqual([groupOf(61, { activity: { unread: true } }), groupOf(61, { mainAgent: { outcome: 'failure' } })], ['review', 'failed'])
  assert.equal(groupOf(25 * 60, { mainAgent: { outcome: 'failure' } }), undefined)
  assert.equal(groupOf(5, { mainAgent: { outcome: 'superseded' } }), 'interrupted')
  assert.equal(groupOf(5, { activity: { listed: false } }), undefined)
  assert.equal(groupOf(1, { stateStartedAt: undefined }), undefined)
})

test('the second line of a finished session', () => {
  const said = { lastAssistantMessage: 'Đã đổi giao diện. Còn test.' }
  assert.equal(rowOf(agent('done', 1, { ...said, activity: { unread: true } })).main, 'Đã đổi giao diện.')
  assert.equal(rowOf(agent('done', 1, said)).main, 'việc')
  const failed = rowOf(agent('done', 1, { ...said, mainAgent: { outcome: 'failure' } }))
  assert.deepEqual([failed.main, failed.full], ['Phiên kết thúc với lỗi', 'Phiên kết thúc với lỗi\nĐã đổi giao diện. Còn test.'])
})

test('rows of one workspace are told apart by their conversation', () => {
  const rows = rowsOf([worktree('a', [agent('working', 1, { conversationName: 'Giá' }), agent('working', 2, { displayName: 'Menu' })]), worktree('b', [agent('working', 3)])])
  assert.deepEqual(rows.map((row) => row.label), ['a-ws · Giá', 'a-ws · Menu', 'b-ws'])
})

test('a merged pull request with failed checks marks the newest session until the checks pass', () => {
  const sessions = [agent('working', 9), agent('working', 2)]
  const failing = worktree('a', sessions, pullRequest('merged', 'failure'), { lastActivityAt: NOW - MINUTE })
  const [first, second] = rowsOf([failing])
  assert.deepEqual([first.id, first.group, first.main], [sessions[1].paneKey, 'failed', 'PR #7 đã merge · 1/2 kiểm tra lỗi'])
  assert.deepEqual(first.pull, { number: 7, state: 'merged', failed: 1, total: 2, url: 'https://x/pull/7' })
  assert.deepEqual([second.group, second.pull], ['working', null])
  assert.ok(rowsOf([{ ...failing, linkedPR: pullRequest('merged', 'success') }]).every((row) => row.group === 'working' && row.pull === null))
})

test('a waiting session keeps its group and gets the pull request', () => {
  const [row] = rowsOf([worktree('a', [agent('waiting', 1)], pullRequest('open', 'failure'))])
  assert.deepEqual([row.group, row.pull.number, row.main], ['needs-you', 7, 'việc'])
})

test('a failing pull request without a session is a row of its own, each only once', () => {
  const alone = worktree('a', [], pullRequest('open', 'failure', 3))
  const rows = rowsOf([alone, alone])
  assert.equal(rows.length, 1)
  assert.deepEqual([rows[0].id, rows[0].isSession, rows[0].label, rows[0].main, rows[0].full, rows[0].canOpen],
    ['pr:https://x/pull/3', false, 'PR #3', 'PR #3 đang mở · 1/2 kiểm tra lỗi', 'Đổi giá', true])
  assert.deepEqual(openTarget([alone], rows[0].id), { workspaceId: 'a-id', terminalId: null })
})

test('a merged pull request without recent activity is left out', () => {
  assert.equal(rowsOf([worktree('a', [], pullRequest('merged', 'failure'), { lastActivityAt: NOW - 49 * 60 * MINUTE })]).length, 0)
})

test('a result under review links to its open pull request', () => {
  const row = rowsOf([worktree('a', [agent('done', 1, { activity: { unread: true } })], pullRequest('open', 'success'))])[0]
  assert.deepEqual([row.group, row.pull.failed], ['review', 0])
})

test('only a terminal address is a terminal', () => {
  const chat = agent('working', 1, { address: 'orca_session_id:x' })
  assert.deepEqual(openTarget([worktree('a', [chat])], chat.paneKey), { workspaceId: 'a-id', terminalId: null })
  assert.equal(openTarget([worktree('a', [chat])], 'gone'), null)
})

test('none, four and fifteen sessions keep a stable order that new figures do not change', () => {
  assert.deepEqual(rowsOf([]), [])
  for (const size of [4, 15]) {
    const agents = Array.from({ length: size }, (_, index) => agent(['working', 'done', 'waiting'][index % 3], index + 1))
    const worktrees = [worktree('a', agents)]
    const before = rowsOf(worktrees).map((row) => row.id)
    const busy = Object.fromEntries(agents.map((one, index) => [one.orcaSessionId, activity({ lastProgressAt: NOW - index * 1000, context: { percent: 90 - index } })]))
    assert.equal(before.length, size)
    assert.deepEqual(rowsOf(worktrees, busy).map((row) => row.id), before)
    assert.equal(rowsOf(worktrees)[0].group, 'needs-you')
  }
})

test('the task is what the person asked; prompts written by a machine give way to the session title', () => {
  const taskOf = (extra) => rowOf(agent('working', 1, extra)).main
  const title = { title: 'Sửa giá' }
  assert.equal(taskOf({ prompt: ' đồng ý ', activity: title }), 'đồng ý')
  assert.equal(taskOf({ prompt: '', activity: title }), 'Sửa giá')
  assert.equal(taskOf({ prompt: '<task-notification>', activity: title }), 'Sửa giá')
  assert.equal(taskOf({ prompt: 'You are working inside Orca, a multi-agent IDE.', activity: title }), 'Sửa giá')
  assert.equal(taskOf({ prompt: null }), '')
  assert.equal(taskOf({ prompt: 'x'.repeat(5000) }).length, 300)
})

test('an answer in Markdown is shown as plain text', () => {
  const [row] = sessionsFrom({ worktrees: [worktree('a', [agent('done', 5, { mainAgent: { outcome: 'success' }, activity: { unread: true }, lastAssistantMessage: '## **PR #7** đã merge vào `main`. Xong.' })])], activities: null, now: NOW })
  assert.equal(row.main, 'PR #7 đã merge vào main.')
})

const data = { sampled_at: new Date(NOW).toISOString(), disk: { active_pct: 61.4, latency_ms: 2 }, space: [{ path: 'C:\\', free_gb: 149.8, low: false }, { path: 'D:\\', free_gb: 12, low: true }], verdict: 'hold', reasons: ['cpu hold: busy 98%'] }
const snapshot = knownParts(data)

test('memory is always known; the disk only from a fresh snapshot', () => {
  const input = { totalBytes: 32 * 1024 ** 3, freeBytes: 8 * 1024 ** 3, snapshot, now: NOW }
  assert.deepEqual(machineView(input), {
    memory: { usedPercent: 75, freeGb: 8 },
    disk: { activePercent: 61, latencyMs: 2, drives: [{ name: 'C:', freeGb: 149.8, low: false }, { name: 'D:', freeGb: 12, low: true }] }
  })
  assert.equal(machineView({ ...input, now: NOW + 61000 }).disk, null)
  assert.equal(machineView({ ...input, snapshot: null }).disk, null)
})

// The disk and space parts are what `ak host watch` wrote on a Mac.
test('a Mac snapshot, which has no busy percentage, still gives latency and free space', () => {
  const known = knownParts({ ...data, disk: { device: 'disk0', active_pct: null, latency_ms: 0.1 }, space: [{ path: '/Users/an/.agentkit/host', free_gb: 158.7, low: false }, { path: '/Volumes/Data/x', free_gb: 9, low: true }] })
  assert.deepEqual(machineView({ totalBytes: 2, freeBytes: 1, snapshot: known, now: NOW }).disk, {
    activePercent: null, latencyMs: 0.1, drives: [{ name: 'ổ hệ thống', freeGb: 158.7, low: false }, { name: 'Data', freeGb: 9, low: true }]
  })
})

test('a snapshot in a changed shape costs only what is no longer known', () => {
  const view = (changes) => {
    const known = knownParts({ ...data, ...changes })
    return { disk: machineView({ totalBytes: 2, freeBytes: 1, snapshot: known, now: NOW }).disk, reason: waitReason(known, NOW) }
  }
  assert.equal(view({}).reason, 'CPU bận 98%')
  assert.equal(view({ disk: { active: 5 } }).disk.activePercent, null)
  assert.equal(view({ disk: null }).disk.drives.length, 2)
  assert.equal(view({ disk: null, space: null }).disk, null)
  assert.deepEqual(view({ space: {} }).disk.drives, [])
  assert.deepEqual(view({ space: [null, { drive: 'C:' }, data.space[1]] }).disk.drives.map(({ name }) => name), ['D:'])
  assert.equal(view({ reasons: 'cpu hold' }).reason, 'máy đang quá tải')
  assert.equal(view({ reasons: [null, 5] }).reason, 'máy đang quá tải')
  assert.equal(knownParts('text'), null)
  assert.equal(knownParts(undefined), null)
})
