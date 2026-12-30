import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commandLabel, estimatedPercent, historyKey, jobsFrom, loggedPercent, waitReason, withDuration } from '../src/host-queue.mjs'

const T = 1_800_000_000_000
const row = (pid, parent, name, command, startedAt = T, folder = null) => ({ pid, parent, name, command, startedAt, folder })
const SHELL = 900
const gate = (pid, command, startedAt = T) => row(pid, SHELL, 'ak.exe', `C:\\bin\\ak.exe host gate -- ${command}`, startedAt, 'D:\\projects\\shop\\')

test('a gate without a command below it waits, also when it has a console host', () => {
  const [job] = jobsFrom([gate(10, 'npm test'), row(11, 10, 'conhost.exe', 'conhost.exe 0x4', T + 1)])
  assert.equal(job.state, 'waiting')
  assert.equal(job.since, T)
  assert.equal(job.label, 'npm test')
})

test('a gate with a command below it runs since that command started', () => {
  const [job] = jobsFrom([gate(10, 'node build.js'), row(12, 10, 'node.exe', 'node build.js', T + 240000)])
  assert.equal(job.state, 'running')
  assert.equal(job.since, T + 240000)
})

test('a process that is older than the gate is not its child: the parent id was reused', () => {
  const [job] = jobsFrom([gate(10, 'npm test'), row(12, 10, 'node.exe', 'node old.js', T - 5000)])
  assert.equal(job.state, 'waiting')
})

test('other ak commands are not jobs, also when their text names the gate', () => {
  const commands = ['ak.exe host watch --interval 5s', 'ak.exe plan create "show the host gate queue"', 'ak.exe secrets run -- ak host gate -- npm test']
  assert.deepEqual(jobsFrom(commands.map((command, i) => row(20 + i, 1, 'ak.exe', command))), [])
})

test('running jobs come first, then the longest wait', () => {
  const rows = [gate(1, 'late', T + 50), gate(2, 'early', T), gate(3, 'busy', T + 90), row(4, 3, 'node.exe', 'node x', T + 95)]
  assert.deepEqual(jobsFrom(rows).map((job) => job.label), ['busy', 'early', 'late'])
})

test('a test run below the gate is recognised with its process', () => {
  const command = 'node C:/Users/me/.claude/hooks/ledger-test-run.cjs --repo "D:/my repo" --index'
  const [job] = jobsFrom([gate(10, command), row(12, 10, 'node.exe', command, T + 5)])
  assert.deepEqual(job.ledgerRun, { pid: 12, startedAt: T + 5 })
  assert.equal(job.label, 'node ledger-test-run.cjs --repo my repo --index')
})

test('the label drops gate options and keeps a second -- of the command itself', () => {
  assert.equal(commandLabel('"C:\\bin\\ak.exe" host gate --max-wait 8m -- pnpm test -- --run'), 'pnpm test -- --run')
  assert.equal(commandLabel('ak host gate --help'), 'ak host gate')
})

test('the label shortens full Mac paths and keeps words that only look like one', () => {
  assert.equal(commandLabel('ak host gate -- /opt/homebrew/bin/node /Users/an/run.cjs --repo .'), 'node run.cjs --repo .')
  assert.equal(commandLabel('ak host gate -- cmd /c dir'), 'cmd /c dir')
  assert.equal(commandLabel('ak host gate -- gh api /repos/o/r/pulls'), 'gh api /repos/o/r/pulls')
  assert.equal(commandLabel('ak host gate -- msbuild /p:OutDir=C:/out/ app.sln'), 'msbuild /p:OutDir=C:/out/ app.sln')
})

test('real percent is the last finished test file', () => {
  assert.equal(loggedPercent('start\n[1/40] ok   a (1s)\n[12/40] FAIL b (2s)\n'), 30)
  assert.equal(loggedPercent('[40/40] SKIP c (0s)\n'), 99, 'the command still runs, so never 100')
})

test('counters that are not test results give no percent', () => {
  assert.equal(loggedPercent('[1/4] Resolving packages...\n'), null)
  assert.equal(loggedPercent('[0/0] ok   x\n'), null)
  assert.equal(loggedPercent(''), null)
})

test('an estimate uses the median of earlier runs and stops at 95', () => {
  assert.equal(estimatedPercent([100, 1000, 110], 55), 50)
  assert.equal(estimatedPercent([100], 5000), 95)
  assert.equal(estimatedPercent([], 50), null)
  assert.equal(estimatedPercent(undefined, 50), null)
})

test('the last five run times are kept, for at most 200 commands', () => {
  const five = [1, 2, 3, 4, 5, 6].reduce((history, ms) => withDuration(history, 'k', ms), {})
  assert.deepEqual(five.k, [2, 3, 4, 5, 6])
  const many = Array.from({ length: 205 }, (_, i) => `key${i}`).reduce((history, key) => withDuration(history, key, 1), {})
  assert.equal(Object.keys(many).length, 200)
  assert.ok(many.key204 && !many.key0)
})

test('the stored key does not contain the command', () => {
  assert.match(historyKey('shop', 'node x --token abc'), /^[0-9a-f]{16}$/)
  assert.notEqual(historyKey('shop', 'npm test'), historyKey('other', 'npm test'))
})

test('the reason for a wait comes from the host snapshot', () => {
  const snapshot = (verdict, reasons) => ({ verdict, reasons, sampled_at: new Date(T).toISOString() })
  assert.equal(waitReason(snapshot('hold', ['disk throttle: active 75% latency 1 ms', 'cpu hold: busy 98%']), T), 'CPU bận 98%')
  assert.equal(waitReason(snapshot('clean', ['space clean: C:\\ has 12.3 GB free (< 25 GB)']), T), 'ổ C:\\ chỉ còn 12.3 GB')
  assert.equal(waitReason(snapshot('hold', ['disk hold: active 12% latency 180 ms']), T), 'ổ đĩa bận 12%, trễ 180 ms')
  assert.equal(waitReason(snapshot('hold', ['gpu hold: busy']), T), 'gpu hold: busy')
  assert.equal(waitReason(snapshot('go', []), T), 'máy đã rảnh, sắp chạy')
  assert.equal(waitReason(snapshot('hold', ['cpu hold: busy 98%']), T + 61000), 'chưa rõ lý do')
  assert.equal(waitReason(snapshot('unknown', []), T), 'chưa rõ lý do')
  assert.equal(waitReason(null, T), 'chưa rõ lý do')
})
