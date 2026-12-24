import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { createBotModels, readBotLaunches } from '../src/bot-models.mjs'

const BOTS = [
  { id: 'one', name: 'One', agent: 'claude', paused: false, specialty: 'x' },
  { id: 'two', name: 'Two', agent: 'codex', paused: true },
  { name: 'no id' }
]

const POOLS = {
  claude: [{ id: 'opus', label: 'Opus', efforts: [{ value: 'high', label: 'High' }, { label: 'no value' }] }, { id: 'plain' }],
  codex: [{ id: 'gpt', label: 'GPT' }]
}

function fakeAgents({ set = async () => ({}), listBots = async () => ({ bots: BOTS }) } = {}) {
  const sets = []
  return {
    sets,
    call: async (args) => {
      if (args[1] === 'list') return listBots()
      sets.push(args)
      return set(args)
    },
    installed: async () => [{ id: 'claude', name: 'Claude' }, { id: 'codex' }],
    models: async (agent) => POOLS[agent]
  }
}

const launches = async () => new Map([['one', { model: 'opus', effort: null }]])
const create = (orcaAgents = fakeAgents(), readLaunches = launches) => createBotModels({ orcaAgents, readLaunches })

test('the view lists every bot, with an unknown launch kept unknown', async () => {
  const bots = create()
  assert.deepEqual(bots.view(), { ready: false, error: null, rows: [] })
  await bots.refresh()
  assert.deepEqual(bots.view(), {
    ready: true, error: null,
    rows: [
      { id: 'one', name: 'One', agent: 'claude', paused: false, launch: { model: 'opus', effort: null } },
      { id: 'two', name: 'Two', agent: 'codex', paused: true, launch: null }
    ]
  })
})

test('an unreadable saved state leaves every launch unknown, a failed bot list is an error', async () => {
  const unreadable = create(fakeAgents(), async () => { throw new Error('locked') })
  await unreadable.refresh()
  assert.equal(unreadable.view().error, null)
  assert.deepEqual(unreadable.view().rows.map((row) => row.launch), [null, null])

  const down = create(fakeAgents({ listBots: async () => { throw new Error('Orca báo lỗi: down') } }))
  await down.refresh()
  assert.deepEqual(down.view(), { ready: true, error: 'Orca báo lỗi: down', rows: [] })
})

test('agents and models have the shape of the contract', async () => {
  const bots = create()
  assert.deepEqual(await bots.agents(), { agents: [{ id: 'claude', name: 'Claude' }, { id: 'codex', name: 'codex' }] })
  assert.deepEqual(await bots.models({ agent: 'claude' }), {
    models: [{ id: 'opus', label: 'Opus', efforts: [{ value: 'high', label: 'High' }] }, { id: 'plain', label: 'plain', efforts: [] }]
  })
  await assert.rejects(bots.models({ agent: 'grok' }), /Agent không có/)
  await assert.rejects(bots.models({ agent: '--x' }), /không hợp lệ/)
})

test('save names the agent only when it changes and the effort only when given', async () => {
  const orcaAgents = fakeAgents()
  const bots = create(orcaAgents)
  const { results, rows } = await bots.save({ bots: ['one', 'two'], agent: 'claude', model: 'opus', effort: 'high' })
  await bots.save({ bots: ['one'], agent: 'claude', model: 'plain' })
  assert.deepEqual(orcaAgents.sets, [
    ['bot', 'set', '--bot', 'one', '--model', 'opus', '--effort', 'high'],
    ['bot', 'set', '--bot', 'two', '--agent', 'claude', '--model', 'opus', '--effort', 'high'],
    ['bot', 'set', '--bot', 'one', '--model', 'plain']
  ])
  assert.deepEqual(results, [{ id: 'one', name: 'One', ok: true, error: null }, { id: 'two', name: 'Two', ok: true, error: null }])
  assert.deepEqual(rows.map((row) => row.id), ['one', 'two'])
})

test('one failed bot does not stop the others', async () => {
  const set = async (args) => {
    if (args[3] === 'one') throw new Error('Orca báo lỗi: busy')
  }
  const orcaAgents = fakeAgents({ set })
  const { results } = await create(orcaAgents).save({ bots: ['one', 'two'], agent: 'codex', model: 'gpt' })
  assert.deepEqual(results.map(({ id, ok, error }) => [id, ok, error]), [['one', false, 'Orca báo lỗi: busy'], ['two', true, null]])
  assert.equal(orcaAgents.sets.length, 2)
})

test('a bad value is refused before any bot changes', async () => {
  const orcaAgents = fakeAgents()
  const bots = create(orcaAgents)
  const good = { bots: ['one'], agent: 'claude', model: 'opus' }
  const bad = [
    [{ bots: [] }, /Chưa chọn bot/], [{ bots: 'one' }, /Chưa chọn bot/], [{ bots: ['one', 'gone'] }, /Bot không còn/],
    [{ bots: ['one', 'one'] }, /bị trùng/], [{ bots: ['--file'] }, /Bot không hợp lệ/], [{ agent: '--file' }, /Agent không hợp lệ/],
    [{ agent: 'grok' }, /Agent không có/], [{ model: '--file' }, /Model không hợp lệ/], [{ model: 'opus,plain' }, /Model không hợp lệ/],
    [{ model: 'gpt' }, /Model không có/], [{ effort: '--file' }, /Effort không hợp lệ/], [{ effort: 'max' }, /không có mức effort/],
    [{ effort: 3 }, /Effort không hợp lệ/], [{ model: 'plain', effort: 'high' }, /không có mức effort/]
  ]
  for (const [wrong, message] of bad) await assert.rejects(bots.save({ ...good, ...wrong }), message)
  assert.deepEqual(orcaAgents.sets, [])
})

test('saves run one at a time', async () => {
  const steps = []
  const set = async (args) => {
    steps.push(`start ${args.at(-1)}`)
    await new Promise((resolve) => setImmediate(resolve))
    steps.push(`end ${args.at(-1)}`)
  }
  const bots = create(fakeAgents({ set }))
  const input = { bots: ['one', 'two'], agent: 'claude' }
  await Promise.all([bots.save({ ...input, model: 'opus' }), bots.save({ ...input, model: 'plain' })])
  const twice = (model) => [`start ${model}`, `end ${model}`, `start ${model}`, `end ${model}`]
  assert.deepEqual(steps, [...twice('opus'), ...twice('plain')])
})

test('a bot without a name or an agent is listed under its id, with the agent unknown', async () => {
  const bots = create(fakeAgents({ listBots: async () => ({ bots: [{ id: 'bare' }] }) }))
  await bots.refresh()
  assert.deepEqual(bots.view().rows, [{ id: 'bare', name: 'bare', agent: null, paused: false, launch: null }])
})

test('a bot without an agent is given the picked one', async () => {
  const orcaAgents = fakeAgents({ listBots: async () => ({ bots: [{ id: 'bare' }] }) })
  await create(orcaAgents).save({ bots: ['bare'], agent: 'claude', model: 'opus' })
  assert.deepEqual(orcaAgents.sets, [['bot', 'set', '--bot', 'bare', '--agent', 'claude', '--model', 'opus']])
})

test('a reading waits for a running save', async () => {
  const steps = []
  const listBots = async () => {
    steps.push('list')
    return { bots: BOTS }
  }
  const set = async () => {
    await new Promise((resolve) => setImmediate(resolve))
    steps.push('set')
  }
  const bots = create(fakeAgents({ set, listBots }))
  await Promise.all([bots.save({ bots: ['one'], agent: 'claude', model: 'opus' }), bots.refresh()])
  assert.deepEqual(steps, ['list', 'set', 'list', 'list'])
})

test('saved model and effort are read from the active profile', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'control-room-bots-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await assert.rejects(readBotLaunches(root))
  await writeFile(path.join(root, 'orca-profile-index.json'), JSON.stringify({ activeProfileId: 'main' }))
  const folder = path.join(root, 'profiles', 'main')
  await mkdir(folder, { recursive: true })
  const database = new DatabaseSync(path.join(folder, 'profile-state.db'))
  database.exec('CREATE TABLE profile_state_documents (domain TEXT, payload TEXT)')
  const saved = [{ id: 'one', launch: { model: 'opus', options: { effort: 'high' } } }, null, { name: 'no id' }, { id: 'two' }]
  database.prepare('INSERT INTO profile_state_documents VALUES (?, ?)').run('bots', JSON.stringify(saved))
  database.close()
  assert.deepEqual(await readBotLaunches(root), new Map([['one', { model: 'opus', effort: 'high' }], ['two', { model: null, effort: null }]]))
})
