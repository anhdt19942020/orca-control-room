import assert from 'node:assert/strict'
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, test } from 'node:test'
import { createSessionActivity } from '../src/session-activity.mjs'

const NOW = 1_800_000_000_000
const folders = []
after(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))))

const stamp = (seconds) => new Date(NOW + seconds * 1000).toISOString()
const lines = (...items) => items.map((item) => `${JSON.stringify(item)}\n`).join('')
const answer = (seconds, content, model = 'claude-opus-5-6') => ({ type: 'assistant', timestamp: stamp(seconds), message: { id: `m${seconds}`, model, usage: { input_tokens: 1000 }, content } })
const write = (seconds, id, file) => [
  answer(seconds, [{ type: 'tool_use', id, name: 'Write', input: { file_path: file, content: 'a\nb' } }]),
  { type: 'user', timestamp: stamp(seconds + 1), message: { content: [{ type: 'tool_result', tool_use_id: id }] } }
]

async function setUp() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'activity-'))
  folders.push(home)
  const root = path.join(home, 'projects')
  const folder = path.join(root, 'one')
  await mkdir(path.join(folder, 'abc', 'subagents'), { recursive: true })
  const databaseFile = path.join(home, 'sessions.db')
  const database = new DatabaseSync(databaseFile)
  database.exec('CREATE TABLE agent_session_records (session_id TEXT, record_json TEXT, adopted_native_id TEXT)')
  const insert = database.prepare('INSERT INTO agent_session_records VALUES (?, ?, ?)')
  const record = (provider) => JSON.stringify({ provider, lease: { leaseDeadlineAt: NOW + 30000 } })
  insert.run('s1', record('claude'), 'abc')
  insert.run('s2', record('codex'), 'abc')
  insert.run('s3', 'not json', 'abc')
  database.close()
  const settingsFile = path.join(home, 'settings.json')
  await writeFile(settingsFile, '{}')
  const clock = { now: NOW + 60000 }
  return {
    activity: createSessionActivity({ root, databaseFile, settingsFile, now: () => clock.now }),
    log: path.join(folder, 'abc.jsonl'),
    sub: path.join(folder, 'abc', 'subagents', 'agent-1.jsonl'),
    clock, folder, root, databaseFile, settingsFile
  }
}

test('the main log gives the state; subagents add their writes and their progress', async () => {
  const { activity, log, sub, folder } = await setUp()
  const running = answer(20, [{ type: 'tool_use', id: 'c', name: 'Bash', input: { command: 'sleep 1' } }], 'claude-haiku-4-5')
  await writeFile(log, lines(...write(1, 'a', path.join(folder, 'main.js'))))
  await writeFile(sub, lines(...write(10, 'b', path.join(folder, 'sub.js')), running))
  const entry = (await activity.read(['s1'])).get('s1')
  assert.equal(entry.model, 'Opus 5.6')
  assert.equal(entry.context.tokens, 1000)
  assert.equal(entry.activity, 'Sửa main.js')
  assert.equal(entry.running, null, 'a call that a subagent left open proves nothing')
  assert.equal(entry.lastProgressAt, NOW + 20000)
  assert.equal(entry.leaseUntil, NOW + 30000)
  assert.deepEqual(entry.edits, { added: 4, removed: 0, files: 2 })
  assert.deepEqual(entry.writes.map(({ file }) => path.basename(file)), ['main.js', 'sub.js'])
  assert.deepEqual(structuredClone(entry), entry)
})

test('later reads take only new lines, a rewritten log starts afresh, and old writes are left out', async () => {
  const { activity, clock, log, folder } = await setUp()
  await writeFile(log, lines(...write(1, 'a', path.join(folder, 'a.js')), ...write(3, 'z', path.join(folder, 'z.js'))))
  await activity.read(['s1'])
  await appendFile(log, lines(...write(5, 'b', path.join(folder, 'b.js'))))
  assert.equal((await activity.read(['s1'])).get('s1').edits.files, 3)
  await writeFile(log, lines(...write(9, 'c', path.join(folder, 'c.js'))))
  assert.equal((await activity.read(['s1'])).get('s1').edits.files, 1)
  clock.now = NOW + 31 * 60000
  const late = (await activity.read(['s1'])).get('s1')
  assert.deepEqual([late.writes, late.edits.files], [[], 1])
})

test('a session without a log has unknown fields, and a log that appears is found a minute later', async () => {
  const { activity, clock, log } = await setUp()
  const first = await activity.read(['s1', 's2', 's3', 'none'])
  assert.deepEqual([...first.keys()], ['s1', 's2', 's3', 'none'])
  assert.deepEqual([first.get('s1').context, first.get('s1').edits, first.get('s1').leaseUntil], [null, null, NOW + 30000])
  assert.equal(first.get('none').leaseUntil, null)
  await writeFile(log, lines(answer(1, [])))
  assert.equal((await activity.read(['s1'])).get('s1').model, null)
  clock.now += 61000
  assert.equal((await activity.read(['s1'])).get('s1').model, 'Opus 5.6')
})

test('an unreadable database is a readable error', async () => {
  const { root, settingsFile, databaseFile } = await setUp()
  const activity = createSessionActivity({ root, settingsFile, databaseFile: `${databaseFile}.missing` })
  await assert.rejects(activity.read(['s1']), /Không đọc được dữ liệu phiên của Orca/)
})

test('a subagent that repeats an error counts while it is at work', async () => {
  const { activity, clock, log, sub } = await setUp()
  const failed = (seconds, id) => [
    answer(seconds, [{ type: 'tool_use', id, name: 'Bash', input: { command: 'make' } }]),
    { type: 'user', timestamp: stamp(seconds + 1), message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: true, content: 'Error: no rule' }] } }
  ]
  await writeFile(log, lines(answer(1, [])))
  await writeFile(sub, lines(...failed(1, 'a'), ...failed(3, 'b'), ...failed(5, 'c')))
  assert.equal((await activity.read(['s1'])).get('s1').repeatedError.count, 3)
  clock.now += 10 * 60000
  assert.equal((await activity.read(['s1'])).get('s1').repeatedError, null)
})
