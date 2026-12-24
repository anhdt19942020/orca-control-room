import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSessionLog, testCounts } from '../src/session-log.mjs'

const NOW = 1_800_000_000_000
const stamp = (seconds) => new Date(NOW + seconds * 1000).toISOString()
const usage = (input, read = 0) => ({ input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: read, output_tokens: 10 })
const answer = (seconds, content, extra = {}) => ({ type: 'assistant', timestamp: stamp(seconds), message: { id: `m${seconds}`, model: 'claude-opus-5-6', usage: usage(100, 900), content }, ...extra })
const call = (seconds, id, name, input = {}) => answer(seconds, [{ type: 'tool_use', id, name, input }])
const result = (seconds, id, content = 'ok', extra = {}) => ({ type: 'user', timestamp: stamp(seconds), message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: false }] }, ...extra })
const error = (seconds, id, content) => ({ type: 'user', timestamp: stamp(seconds), message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: true }] } })
const prompt = (seconds, content = 'làm tiếp', extra = {}) => ({ type: 'user', timestamp: stamp(seconds), message: { content }, ...extra })
const started = (seconds, id) => ({ type: 'call-started', timestamp: stamp(seconds), toolUseId: id, name: 'Bash' })
const request = (seconds) => ({ type: 'api-request', timestamp: stamp(seconds) })
const compaction = (seconds, postTokens) => ({ type: 'system', subtype: 'compact_boundary', timestamp: stamp(seconds), compactMetadata: { postTokens } })

function viewOf(...lines) {
  const log = createSessionLog()
  lines.forEach((line) => log.add(typeof line === 'string' ? line : JSON.stringify(line)))
  return log.view()
}

const bash = (seconds, id, command, extra) => call(seconds, id, 'Bash', { command, ...extra })
// One run of a command that fails, as two log lines.
const failing = (seconds, id, command, output) => [bash(seconds, id, command), error(seconds + 1, id, output)]

test('the context is that of the last answer, not a sum, and a compaction lowers it until the next one', () => {
  const lines = [answer(1, []), answer(2, [], { message: { id: 'b', model: 'claude-opus-5-6', usage: usage(1000, 4000) } })]
  assert.equal(viewOf(...lines).contextTokens, 5010)
  const compacted = viewOf(...lines, compaction(3, 1200))
  assert.deepEqual([compacted.contextTokens, compacted.compactions], [1200, 1])
  assert.equal(viewOf(...lines, compaction(3, 1200), answer(4, [])).contextTokens, 1010)
})

test('answers of subagents and made-up answers leave model and context alone', () => {
  const view = viewOf(
    answer(1, []),
    answer(2, [], { isSidechain: true, message: { id: 's', model: 'claude-haiku-4-5', usage: usage(5) } }),
    answer(3, [], { message: { id: 'x', model: '<synthetic>', usage: usage(0) } })
  )
  assert.deepEqual([view.model, view.contextTokens], ['claude-opus-5-6', 1010])
  assert.equal(viewOf(prompt(1)).contextTokens, null)
})

test('a broken line is ignored and a repeated call counts once', () => {
  assert.equal(viewOf('{"type":"assistant", broken', bash(1, 'a', 'ls'), result(2, 'a'), bash(1, 'a', 'ls')).running, null)
})

test('a request without an answer means thinking', () => {
  const thinking = viewOf(prompt(1), request(2))
  assert.deepEqual([thinking.thinkingSince, thinking.step], [NOW + 2000, 'Suy luận'])
  assert.equal(viewOf(request(2), answer(3, [])).thinkingSince, null)
})

test('a call runs from its start to its result; until then it is awaited', () => {
  const lines = [started(0, 'z'), bash(1, 'a', 'npm run build', { description: 'Build the app' })]
  assert.deepEqual([viewOf(...lines).running, viewOf(...lines).awaiting], [null, 'Build the app'])
  assert.deepEqual(viewOf(...lines, started(5, 'a')).running, { name: 'Bash', description: 'Build the app', startedAt: NOW + 5000 })
  assert.equal(viewOf(...lines, started(5, 'a')).awaiting, null)
  assert.equal(viewOf(...lines, result(9, 'a')).running, null)
  assert.equal(viewOf(bash(1, 'a', 'ls')).running.name, 'Bash', 'a log without start lines')
  const both = viewOf(started(0, 'z'), call(1, 'b', 'Agent', { description: 'Tìm mã' }), ...lines)
  assert.deepEqual([both.running.description, both.awaiting], ['Tìm mã', 'Build the app'])
  const queued = viewOf(...lines, bash(1, 'b', 'git status', { description: 'Show the state' }))
  assert.equal(queued.awaiting, 'Build the app')
})

test('a prompt or a compaction keeps a running call; a call that was interrupted or left behind is dropped', () => {
  const build = bash(1, 'a', 'npm run build')
  assert.equal(viewOf(build, prompt(2)).running.name, 'Bash')
  assert.equal(viewOf(build, compaction(2)).running.name, 'Bash')
  assert.equal(viewOf(build, prompt(2), request(3)).running, null)
  assert.equal(viewOf(build, prompt(2, [{ type: 'text', text: '[Request interrupted by user]' }])).running, null)
})

test('an open question is kept with the time it was asked', () => {
  const ask = call(1, 'q', 'AskUserQuestion', { questions: [{ question: 'Đổi database?' }, { question: 'Chạy ngay?' }] })
  assert.deepEqual(viewOf(ask).question, { text: 'Đổi database? · Chạy ngay?', askedAt: NOW + 1000 })
  assert.equal(viewOf(ask, result(2, 'q')).question, null)
})

test('the activity is short and specific, stays after the call and is cleared by a new prompt', () => {
  const activityOf = (name, input) => viewOf(call(1, 'a', name, input), result(2, 'a')).activity
  assert.equal(activityOf('Edit', { file_path: 'D:\\x\\price.mjs' }), 'Sửa price.mjs')
  assert.equal(activityOf('Read', { file_path: '/x/a.md' }), 'Đọc a.md')
  assert.equal(activityOf('Grep', { pattern: 'x' }), 'Tìm trong mã')
  assert.equal(activityOf('Skill', { skill: 'test' }), 'Dùng skill test')
  assert.equal(activityOf('mcp__dbx__dbx_execute_query', {}), 'dbx_execute_query')
  assert.equal(activityOf('Bash', { command: `${'x'.repeat(200)}\nsecond` }).length, 120)
  assert.equal(viewOf(bash(1, 'a', 'ls'), result(2, 'a'), prompt(3)).activity, null)
})

test('housekeeping calls keep the label and the step of the work before them', () => {
  const view = viewOf(call(1, 'a', 'Edit', { file_path: '/x/a.js' }), result(2, 'a'), call(3, 'b', 'TaskUpdate', { taskId: '1' }), result(4, 'b'))
  assert.deepEqual([view.activity, view.step], ['Sửa a.js', 'Sửa code'])
})

test('lines written by the machine are not new prompts', () => {
  const after = (line) => viewOf(bash(1, 'a', 'ls'), result(2, 'a'), line).activity
  assert.equal(after(prompt(3, '<task-notification>', { origin: { kind: 'task-notification' } })), 'ls')
  assert.equal(after(prompt(3, 'skill text', { isMeta: true })), 'ls')
  assert.equal(after(prompt(3, 'summary', { isCompactSummary: true })), 'ls')
  assert.equal(after(prompt(3, '<local-command-stdout>done</local-command-stdout>')), 'ls')
})

test('the step follows the command that starts, not words inside quotes', () => {
  const stepOf = (command) => viewOf(bash(1, 'a', command)).step
  const tests = ['node --test', 'cd x && npm test', 'CI=1 npx vitest run', 'ak host gate -- ./vendor/bin/phpunit', 'php artisan test --filter=A', 'rtk proxy pnpm run test:unit', 'node scripts/run-tests.cjs --all']
  for (const command of tests) assert.equal(stepOf(command), 'Chạy test', command)
  for (const command of ['npm run build', 'tsc --noEmit', 'composer install', 'docker compose build']) assert.equal(stepOf(command), 'Build', command)
  for (const command of ['git commit -m "fix: npm test && tsc"', "echo 'npm run build'", 'cat tests/run-tests.cjs']) assert.equal(stepOf(command), 'Chạy lệnh', command)
  assert.equal(viewOf(call(1, 'a', 'Glob', {})).step, 'Đọc mã')
  assert.equal(viewOf(call(1, 'a', 'Write', { file_path: 'a' })).step, 'Sửa code')
  assert.equal(viewOf(call(1, 'a', 'Agent', { subagent_type: 'code-reviewer' })).step, 'Review')
})

test('test counts are read from the common runners', () => {
  assert.deepEqual(testCounts('ℹ tests 61\nℹ pass 60\n'), { passed: 60, total: 61 })
  assert.deepEqual(testCounts('# tests 3\n# pass 3\n'), { passed: 3, total: 3 })
  assert.deepEqual(testCounts('Tests:       1 failed, 42 passed, 43 total'), { passed: 42, total: 43 })
  assert.deepEqual(testCounts('      Tests  42 passed (43)'), { passed: 42, total: 43 })
  assert.deepEqual(testCounts('OK (48 tests, 90 assertions)'), { passed: 48, total: 48 })
  assert.deepEqual(testCounts('Tests: 48, Assertions: 90, Failures: 2, Errors: 1.'), { passed: 45, total: 48 })
  assert.deepEqual(testCounts('  Tests:    2 failed, 46 passed (90 assertions)'), { passed: 46, total: 48 })
  assert.deepEqual(testCounts('=== 2 failed, 46 passed in 1.20s ==='), { passed: 46, total: 48 })
  assert.equal(testCounts('compiled without errors'), null)
})

test('the counts are those of the last finished test command', () => {
  const run = [bash(1, 'a', 'node --test'), result(2, 'a', '# tests 5\n# pass 4')]
  const again = bash(3, 'b', 'node --test')
  assert.deepEqual(viewOf(...run).tests, { passed: 4, total: 5 })
  assert.deepEqual(viewOf(...run, again, result(4, 'b', 'started', { toolUseResult: { backgroundTaskId: 'x' } })).tests, { passed: 4, total: 5 })
  assert.equal(viewOf(...run, again, result(4, 'b', 'no counts')).tests, null)
})

test('edits are counted from the patch, from a new file, and from the request when there is no result', () => {
  const patch = { filePath: '/w/a.js', structuredPatch: [{ newStart: 10, newLines: 3, lines: [' x', '-old', '+new', '+more'] }] }
  const created = { type: 'create', filePath: '/w/b.js', content: '1\n2\n3\n', structuredPatch: [] }
  const view = viewOf(
    call(1, 'a', 'Edit', { file_path: '/w/a.js' }), result(2, 'a', 'ok', { toolUseResult: patch }),
    call(3, 'b', 'Write', { file_path: '/w/b.js' }), result(4, 'b', 'ok', { toolUseResult: created }),
    call(5, 'c', 'Edit', { file_path: '/w/c.js', old_string: 'a\nb\nc', new_string: 'a\nB\nc' }), result(6, 'c'),
    call(7, 'd', 'Edit', { file_path: '/w/d.js', new_string: 'x' }), error(8, 'd', 'String not found')
  )
  assert.deepEqual(view.edits, { added: 6, removed: 2, files: 3 })
  assert.deepEqual(view.writes, [
    { file: '/w/a.js', at: NOW + 2000, ranges: [[10, 12]] },
    { file: '/w/b.js', at: NOW + 4000, ranges: [[1, 3]] },
    { file: '/w/c.js', at: NOW + 6000, ranges: [] }
  ])
  assert.equal(viewOf(prompt(1)).edits, null)
})

const FAILURE = 'Exit code 1\nError: cannot find module x\n    at line 3'
const attempts = [1, 3, 5].flatMap((at) => failing(at, `f${at}`, 'node build.js', `${FAILURE} 2027-01-0${at} took ${at}ms`))

test('one run that prints an error three times is one attempt', () => {
  assert.equal(viewOf(...failing(1, 'a', 'npm test', 'Error: x\nError: x\nError: x')).repeatedError, null)
})

test('three attempts with the same error warn, and success of the operation clears it', () => {
  assert.equal(viewOf(...attempts.slice(0, 4)).repeatedError, null)
  assert.deepEqual(viewOf(...attempts).repeatedError, { count: 3, operation: 'Bash node build.js', error: 'Error: cannot find module x' })
  assert.equal(viewOf(...attempts, bash(7, 'ok', 'node build.js'), result(8, 'ok')).repeatedError, null)
})

test('another error for the same operation starts again', () => {
  assert.equal(viewOf(...attempts, ...failing(7, 'o', 'node build.js', 'Exit code 1\nSyntaxError: y')).repeatedError, null)
})

test('a new prompt or enough other successful steps clear a repeated error', () => {
  const others = (count) => Array.from({ length: count }, (_, index) => [bash(10 + index, `n${index}`, `echo ${index}`), result(10 + index, `n${index}`)]).flat()
  assert.equal(viewOf(...attempts, ...others(4)).repeatedError.count, 3)
  assert.equal(viewOf(...attempts, ...others(5)).repeatedError, null)
  assert.equal(viewOf(...attempts, prompt(9)).repeatedError, null)
})

test('a denied call counts as an attempt', () => {
  const denied = [1, 3, 5].flatMap((at) => [bash(at, `d${at}`, 'rm x'), { ...error(at + 1, `d${at}`, 'Permission denied by rule'), toolDenialKind: 'permission-rule' }])
  assert.equal(viewOf(...denied).repeatedError.count, 3)
})

test('progress is the newest answer, result, start or prompt', () => {
  assert.equal(viewOf(bash(1, 'a', 'ls'), started(4, 'a'), request(9)).lastProgressAt, NOW + 4000)
  assert.equal(viewOf(request(9)).lastProgressAt, null)
})

test('runs that fail for different reasons are not one repeated error', () => {
  const runOf = (at, failure) => failing(at, `r${at}`, 'npm test', `Exit code 1\n> shop@1.0.0 test\n> node --test\n\n${failure}`)
  assert.equal(viewOf(...runOf(1, '✖ adds a price'), ...runOf(3, '✖ removes a price'), ...runOf(5, '✖ shows a price')).repeatedError, null)
  assert.equal(viewOf(...runOf(1, '17 failed'), ...runOf(3, '3 failed'), ...runOf(5, '1 failed')).repeatedError, null)
  const same = viewOf(...runOf(1, 'x.js:10:4 Error: no price'), ...runOf(3, 'x.js:12:4 Error: no price'), ...runOf(5, 'x.js:19:4 Error: no price'))
  assert.deepEqual([same.repeatedError.count, same.repeatedError.error], [3, 'x.js:19:4 Error: no price'])
})

test('passing tests with an error in their name are not the error, and the end of a long output counts', () => {
  const passed = Array.from({ length: 45 }, (_, i) => `✔ an error is shown ${i} (1ms)`).join('\n')
  const runOf = (at, failure) => failing(at, `r${at}`, 'npm test', `Exit code 1\n${passed}\n${'- note\n'.repeat(5000)}${failure}`)
  assert.equal(viewOf(...runOf(1, '✖ adds a price'), ...runOf(3, '✖ removes a price'), ...runOf(5, '✖ shows a price')).repeatedError, null)
  assert.equal(viewOf(...runOf(1, '✖ price'), ...runOf(3, '✖ price'), ...runOf(5, '✖ price')).repeatedError.error, '✖ price')
})

test('fields of an unexpected type and very long words do no harm', () => {
  assert.equal(viewOf(call(1, 'a', 'Bash', { command: 5, description: 7 })).activity, '7')
  assert.equal(viewOf(call(1, 'a', 'AskUserQuestion', { questions: 'x' })).question.text, '')
  const from = Date.now()
  viewOf(bash(1, 'a', 'x'.repeat(200000)), error(2, 'a', 'y'.repeat(200000)))
  assert.ok(Date.now() - from < 2000)
})
