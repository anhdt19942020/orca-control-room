import assert from 'node:assert/strict'
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createModelUsage, modelName, modelShares } from '../src/model-usage.mjs'

const HOUR = 3600000
const START = Date.now()
const line = (id, model, output, at = START) =>
  JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), message: { id, model, usage: { output_tokens: output } } }) + '\n'

async function logs(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'control-room-logs-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'shop', 'session', 'subagents'), { recursive: true })
  return { root, main: path.join(root, 'shop', 'a.jsonl'), sub: path.join(root, 'shop', 'session', 'subagents', 'b.jsonl') }
}

const percents = (shares) => Object.fromEntries(shares.map(({ name, percent }) => [name, percent]))

test('shares follow the output of each model, with subagents included', async (t) => {
  const { root, main, sub } = await logs(t)
  await writeFile(main, '{"type":"user"}\nnot json "usage" "assistant"\n' + line('1', 'claude-opus-5-6', 300))
  await writeFile(sub, line('2', 'claude-sonnet-5-6', 100))
  assert.deepEqual(percents((await createModelUsage({ root }).scan()).models), { 'Opus 5.6': 75, 'Sonnet 5.6': 25 })
})

test('one answer counts once: repeated lines and copies in a resumed session', async (t) => {
  const { root, main, sub } = await logs(t)
  await writeFile(main, line('1', 'claude-opus-5-6', 2) + line('1', 'claude-opus-5-6', 300))
  await writeFile(sub, line('1', 'claude-opus-5-6', 300) + line('2', 'claude-sonnet-5-6', 300))
  const { models: shares } = await createModelUsage({ root }).scan()
  assert.deepEqual(percents(shares), { 'Opus 5.6': 50, 'Sonnet 5.6': 50 })
  assert.equal(shares[0].messages, 1)
})

test('a later scan adds new lines, and a half-written line only once it is complete', async (t) => {
  const { root, main } = await logs(t)
  const usage = createModelUsage({ root })
  const added = line('2', 'claude-sonnet-5-6', 100)
  await writeFile(main, line('1', 'claude-opus-5-6', 100) + added.slice(0, 40))
  assert.deepEqual(percents((await usage.scan()).models), { 'Opus 5.6': 100 })
  await appendFile(main, added.slice(40))
  assert.deepEqual(percents((await usage.scan()).models), { 'Opus 5.6': 50, 'Sonnet 5.6': 50 })
})

test('lines longer than one read, with Vietnamese text cut in the middle, count', async (t) => {
  const { root, main } = await logs(t)
  const long = JSON.stringify({ type: 'user', text: 'ệ'.repeat(700000) }) + '\n'
  await writeFile(main, long + line('1', 'claude-opus-5-6', 100) + long + line('2', 'claude-sonnet-5-6', 100))
  assert.deepEqual(percents((await createModelUsage({ root }).scan()).models), { 'Opus 5.6': 50, 'Sonnet 5.6': 50 })
})

test('a log that was emptied and written again is read from its start', async (t) => {
  const { root, main } = await logs(t)
  const usage = createModelUsage({ root })
  await writeFile(main, line('1', 'claude-opus-5-6', 100))
  await usage.scan()
  await writeFile(main, '')
  await usage.scan()
  await writeFile(main, line('2', 'claude-sonnet-5-6', 100) + line('3', 'claude-sonnet-5-6', 200))
  const { models: shares } = await usage.scan()
  assert.deepEqual(shares.map(({ name, messages }) => [name, messages]), [['Sonnet 5.6', 2], ['Opus 5.6', 1]])
})

test('answers leave the count after 24 hours', async (t) => {
  const { root, main } = await logs(t)
  let now = START
  const usage = createModelUsage({ root, now: () => now })
  await writeFile(main, line('0', 'claude-opus-4-8', 900, START - 25 * HOUR) + line('1', 'claude-opus-5-6', 100, START - 20 * HOUR) + line('2', 'claude-sonnet-5-6', 100))
  assert.deepEqual(percents((await usage.scan()).models), { 'Opus 5.6': 50, 'Sonnet 5.6': 50 })
  now = START + 5 * HOUR
  assert.deepEqual(percents((await usage.scan()).models), { 'Sonnet 5.6': 100 })
})

test('small shares are joined and models without output are left out', () => {
  const answers = ['a', 'b', 'c', 'd', 'e', 'f'].map((model, i) => ({ model, output: 60 - i * 10 }))
  const shares = modelShares([...answers, { model: '<synthetic>', output: 0 }])
  assert.deepEqual(shares.map(({ name }) => name), ['a', 'b', 'c', 'd', 'Khác'])
  assert.equal(shares.at(-1).percent, 14)
  assert.deepEqual(modelShares([]), [])
})

test('model ids read as names', () => {
  assert.equal(modelName('claude-opus-5-6'), 'Opus 5.6')
  assert.equal(modelName('claude-haiku-4-5-20251001'), 'Haiku 4.5')
  assert.equal(modelName('claude-sonnet-4-20250514'), 'Sonnet 4')
  assert.equal(modelName('gpt-6-astra'), 'gpt-6-astra')
})

const answer = (id, usage, content = [], model = 'claude-opus-5-6', at = START) =>
  JSON.stringify({ type: 'assistant', timestamp: new Date(at).toISOString(), message: { id, model, usage, content } }) + '\n'
const ask = (id) => ({ type: 'tool_use', id, name: 'AskUserQuestion', input: {} })
const reply = (id, extra = {}, at = START) =>
  JSON.stringify({ type: 'user', timestamp: new Date(at).toISOString(), message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'x' }] }, ...extra }) + '\n'

test('tokens are summed once for each answer, without program-written ones', async (t) => {
  const { root, main, sub } = await logs(t)
  const usage = { input_tokens: 10, cache_creation_input_tokens: 20, cache_read_input_tokens: 30 }
  await writeFile(main, answer('1', { ...usage, output_tokens: 2 }) + answer('1', { ...usage, output_tokens: 40 }) + answer('s', { ...usage, output_tokens: 9 }, [], '<synthetic>'))
  await writeFile(sub, answer('1', { ...usage, output_tokens: 40 }) + answer('2', { output_tokens: 5 }))
  assert.deepEqual((await createModelUsage({ root }).scan()).tokens, { total: 105, input: 10, cacheWrite: 20, cacheRead: 30, output: 45 })
})

test('questions count once each, without those nobody saw, for 24 hours', async (t) => {
  const { root, main, sub } = await logs(t)
  let now = START
  const usage = createModelUsage({ root, now: () => now })
  const first = answer('1', { output_tokens: 1 }, [ask('q1')], 'claude-opus-5-6', START - 20 * HOUR)
  await writeFile(main, first + reply('q1', {}, START - 20 * HOUR) + answer('2', { output_tokens: 1 }, [ask('q2'), ask('q3'), ask('q4')]) + reply('q4', { toolDenialKind: 'user-rejected' }))
  await writeFile(sub, first + reply('q2', { toolDenialKind: 'permission-rule' }))
  assert.equal((await usage.scan()).questions, 3)
  now = START + 5 * HOUR
  assert.equal((await usage.scan()).questions, 2)
})
