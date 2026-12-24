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
  assert.deepEqual(percents(await createModelUsage({ root }).scan()), { 'Opus 5.6': 75, 'Sonnet 5.6': 25 })
})

test('one answer counts once: repeated lines and copies in a resumed session', async (t) => {
  const { root, main, sub } = await logs(t)
  await writeFile(main, line('1', 'claude-opus-5-6', 2) + line('1', 'claude-opus-5-6', 300))
  await writeFile(sub, line('1', 'claude-opus-5-6', 300) + line('2', 'claude-sonnet-5-6', 300))
  const shares = await createModelUsage({ root }).scan()
  assert.deepEqual(percents(shares), { 'Opus 5.6': 50, 'Sonnet 5.6': 50 })
  assert.equal(shares[0].messages, 1)
})

test('a later scan adds new lines, and a half-written line only once it is complete', async (t) => {
  const { root, main } = await logs(t)
  const usage = createModelUsage({ root })
  const added = line('2', 'claude-sonnet-5-6', 100)
  await writeFile(main, line('1', 'claude-opus-5-6', 100) + added.slice(0, 40))
  assert.deepEqual(percents(await usage.scan()), { 'Opus 5.6': 100 })
  await appendFile(main, added.slice(40))
  assert.deepEqual(percents(await usage.scan()), { 'Opus 5.6': 50, 'Sonnet 5.6': 50 })
})

test('lines longer than one read, with Vietnamese text cut in the middle, count', async (t) => {
  const { root, main } = await logs(t)
  const long = JSON.stringify({ type: 'user', text: 'ệ'.repeat(700000) }) + '\n'
  await writeFile(main, long + line('1', 'claude-opus-5-6', 100) + long + line('2', 'claude-sonnet-5-6', 100))
  assert.deepEqual(percents(await createModelUsage({ root }).scan()), { 'Opus 5.6': 50, 'Sonnet 5.6': 50 })
})

test('a log that was emptied and written again is read from its start', async (t) => {
  const { root, main } = await logs(t)
  const usage = createModelUsage({ root })
  await writeFile(main, line('1', 'claude-opus-5-6', 100))
  await usage.scan()
  await writeFile(main, '')
  await usage.scan()
  await writeFile(main, line('2', 'claude-sonnet-5-6', 100) + line('3', 'claude-sonnet-5-6', 200))
  const shares = await usage.scan()
  assert.deepEqual(shares.map(({ name, messages }) => [name, messages]), [['Sonnet 5.6', 2], ['Opus 5.6', 1]])
})

test('answers leave the count after 24 hours', async (t) => {
  const { root, main } = await logs(t)
  let now = START
  const usage = createModelUsage({ root, now: () => now })
  await writeFile(main, line('0', 'claude-opus-4-8', 900, START - 25 * HOUR) + line('1', 'claude-opus-5-6', 100, START - 20 * HOUR) + line('2', 'claude-sonnet-5-6', 100))
  assert.deepEqual(percents(await usage.scan()), { 'Opus 5.6': 50, 'Sonnet 5.6': 50 })
  now = START + 5 * HOUR
  assert.deepEqual(percents(await usage.scan()), { 'Sonnet 5.6': 100 })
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
