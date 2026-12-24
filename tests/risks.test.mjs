import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDisconnected, overlapWarnings, repeatedErrorWarning, stuckWarning } from '../src/risks.mjs'

const NOW = 1_800_000_000_000
const MINUTE = 60000
const agent = { state: 'working' }
const silent = { lastProgressAt: NOW - 8 * MINUTE, leaseUntil: NOW + 20000, running: null, thinkingSince: null }
const stuck = (activity, extra) => stuckWarning({ agent: { ...agent, ...extra }, activity: { ...silent, ...activity }, now: NOW })

test('a running session that is silent for five minutes may be stuck', () => {
  assert.deepEqual(stuck({}), { kind: 'stuck', text: 'Có thể bị kẹt · không có tiến triển 8 phút', detail: '' })
  assert.equal(stuck({ lastProgressAt: NOW - 4 * MINUTE }), null)
})

test('a long command, waiting for permission, a lost connection and confirmed thinking are not stuck', () => {
  assert.equal(stuck({ lastProgressAt: NOW - 15 * MINUTE, running: { confirmed: true } }), null)
  assert.equal(stuck({}, { state: 'waiting' }), null)
  assert.equal(stuck({ leaseUntil: NOW - 5 * MINUTE }), null)
  assert.equal(stuck({ leaseUntil: null }), null)
  assert.equal(stuck({ thinkingSince: NOW - 10 * MINUTE }), null)
  assert.notEqual(stuck({ thinkingSince: NOW - 16 * MINUTE }), null)
  assert.equal(stuck({}, { workingMode: 'monitoring' }), null)
  assert.equal(stuck({}, { children: [{ state: 'working' }] }), null)
  assert.equal(stuck({ lastProgressAt: null }), null)
  assert.equal(stuckWarning({ agent, activity: null, now: NOW }), null)
})

test('a prompt that was just sent to a session that was idle for hours is not stuck', () => {
  assert.equal(stuck({ lastProgressAt: NOW - 200 * MINUTE }, { stateStartedAt: NOW - 1000 }), null)
  assert.match(stuck({ lastProgressAt: NOW - 200 * MINUTE }, { stateStartedAt: NOW - 6 * MINUTE }).text, /6 phút/)
})

test('disconnected means that the hold on the session ran out a while ago', () => {
  const lost = (leaseUntil) => isDisconnected({ agent, activity: { leaseUntil }, now: NOW })
  assert.deepEqual([lost(NOW - 91000), lost(NOW - 89000), lost(null)], [true, false, false])
})

test('a repeated error names the operation and the error', () => {
  const activity = { repeatedError: { count: 3, operation: 'Bash npm test', error: 'Error: x' } }
  assert.deepEqual(repeatedErrorWarning(activity), { kind: 'repeated-error', text: 'Cùng lỗi 3 lần liên tiếp', detail: 'Bash npm test: Error: x' })
  assert.equal(repeatedErrorWarning({ repeatedError: null }), null)
})

const write = (file, ranges = [[1, 2]], minutesAgo = 1) => ({ file, ranges, at: NOW - minutesAgo * MINUTE })
const session = (id, writes, extra) => ({ id, name: `phiên ${id}`, isActive: true, writes, ...extra })
const overlaps = (...sessions) => overlapWarnings(sessions, NOW, ['/w/one', '/w/two'])

test('two running sessions that write one file are warned, with the lines when they meet', () => {
  const found = overlaps(session('a', [write('/w/one/src/x.js')]), session('b', [write('/w/one/src/x.js', [[2, 9]])]))
  assert.deepEqual(found.get('a'), [{ kind: 'overlap', text: 'Sửa chồng file x.js · trùng vùng dòng', detail: 'src/x.js · phiên b' }])
  assert.equal(found.get('b')[0].detail, 'src/x.js · phiên a')
  const apart = overlaps(session('a', [write('/w/one/x.js')]), session('b', [write('/w/one/x.js', [[30, 40]])]))
  assert.equal(apart.get('a')[0].text, 'Sửa chồng file x.js')
})

test('another worktree, a finished session, an old write or a file outside every worktree is no overlap', () => {
  const count = (mine, theirs, extra) => overlaps(session('a', [mine]), session('b', [theirs], extra)).get('a').length
  assert.equal(count(write('/w/one/x.js'), write('/w/two/x.js')), 0)
  assert.equal(count(write('/w/one/x.js'), write('/w/one/x.js'), { isActive: false }), 0)
  assert.equal(count(write('/w/one/x.js'), write('/w/one/x.js', [[1, 2]], 31)), 0)
  assert.equal(count(write('/tmp/x.js'), write('/tmp/x.js')), 0)
})

test('only the three newest overlapping files are shown', () => {
  const files = [1, 2, 3, 4].map((age) => write(`/w/one/f${age}`, [], age))
  const found = overlaps(session('a', files), session('b', files)).get('a')
  assert.deepEqual(found.map(({ text }) => text), ['Sửa chồng file f1', 'Sửa chồng file f2', 'Sửa chồng file f3'])
})
