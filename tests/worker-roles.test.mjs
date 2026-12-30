import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createWorkerRoles, findCli, nodeProgram, runNode } from '../src/worker-roles.mjs'

const cli = findCli()
const needsCli = { skip: cli ? false : 'the man-dispatch CLI is not installed on this machine' }

test('inside the Bun program of a Mac app, scripts run with the main program of that app', async (t) => {
  const contents = await mkdtemp(path.join(os.tmpdir(), 'orca-app-'))
  t.after(() => rm(contents, { recursive: true, force: true }))
  const runtime = path.join(contents, 'Resources', 'runtime', 'bun-aot', 'orca-runtime')
  assert.equal(nodeProgram(runtime), runtime)
  const app = path.join(contents, 'MacOS', 'Orca')
  await mkdir(path.dirname(app))
  await writeFile(app, '')
  assert.equal(nodeProgram(runtime), app)
  assert.equal(nodeProgram(process.execPath), process.execPath)
})

const role = (agent, fallback, models, write = 'owned-files', git = 'none') => ({
  agent, fallback, models, effort: { min: 'medium', max: 'high' }, permissions: { write, git, network: 'none' }
})

const fixture = () => ({
  version: 1,
  roles: {
    fix: role('claude', [], ['sonnet']),
    grade: role('omp', ['claude'], ['cockpit/astra', 'sonnet'], 'report-only', 'read'),
    general: role('claude', ['omp'], ['sonnet', 'cockpit/astra'])
  },
  agents: {
    omp: { costCapUsd: 10, efforts: ['low', 'medium', 'high'], probes: {}, models: [{ id: 'cockpit/astra', tier: 3 }] },
    claude: { costCapUsd: 30, efforts: ['low', 'medium', 'high'], probes: {}, models: [{ id: 'sonnet', tier: 2 }] }
  },
  freeTierAllowed: false,
  probeTtlHours: 24,
  lastModels: { fix: { agent: 'claude', model: 'sonnet' } }
})

const POOLS = { omp: ['other/new', 'cockpit/astra'], claude: ['sonnet', 'opus'], codex: ['gpt'] }

function fakeOrca(calls) {
  return async (args) => {
    calls.push(args.join(' '))
    if (args[1] === 'installed') {
      return JSON.stringify({ ok: true, result: { agents: ['codex', 'claude', 'omp', 'grok'].map((id) => ({ id, name: id.toUpperCase() })) } })
    }
    const pool = POOLS[args[3]]
    if (!pool) return JSON.stringify({ ok: false, error: { message: 'The provider account is signed out.' } })
    return JSON.stringify({ ok: true, result: { models: pool.map((id) => ({ id, label: `Label ${id}` })) } })
  }
}

async function setup(t, { config = fixture(), ...options } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'control-room-roles-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const configFile = path.join(root, 'orca-workers.json')
  if (config) await writeFile(configFile, JSON.stringify(config, null, 2))
  const tempDir = path.join(root, 'temp')
  await mkdir(tempDir)
  const orcaCalls = []
  const roles = createWorkerRoles({ configFile, cliFile: cli, runOrca: fakeOrca(orcaCalls), tempDir, ...options })
  const saved = async () => JSON.parse(await readFile(configFile, 'utf8'))
  return { roles, configFile, tempDir, orcaCalls, saved }
}

const chain = (...pairs) => pairs.map(([agent, model, ...others]) => ({ agent, model, others }))
const hashOf = async (file) => createHash('sha256').update(await readFile(file)).digest('hex')

test('the view shows the chain of the three roles', needsCli, async (t) => {
  const { roles } = await setup(t)
  assert.equal(roles.view().ready, false)
  await roles.refresh()
  assert.deepEqual(roles.view(), {
    ready: true, error: null, missing: false,
    rows: [
      { role: 'fix', chain: chain(['claude', 'sonnet']), lastModel: 'sonnet' },
      { role: 'grade', chain: chain(['omp', 'cockpit/astra'], ['claude', 'sonnet']), lastModel: null },
      { role: 'general', chain: chain(['claude', 'sonnet'], ['omp', 'cockpit/astra']), lastModel: null }
    ]
  })
})

test('a missing config and a missing tool are told apart', needsCli, async (t) => {
  const { roles } = await setup(t, { config: null })
  await roles.refresh()
  assert.deepEqual(roles.view(), { ready: true, error: null, missing: true, rows: [] })
  await assert.rejects(roles.preview({ role: 'fix', agent: 'claude', model: 'sonnet' }), /Chưa có bảng phân vai/)

  const without = await setup(t, { cliFile: null })
  await without.roles.refresh()
  assert.equal(without.roles.view().error, 'Không tìm thấy công cụ phân vai của harness (man-dispatch).')
  assert.equal(without.roles.view().missing, false)
  await assert.rejects(without.roles.agents(), /man-dispatch/)
})

test('declared agents and models come first, with their tier', needsCli, async (t) => {
  let time = 0
  const { roles, orcaCalls } = await setup(t, { now: () => time })
  assert.deepEqual((await roles.agents()).agents.map(({ id, declared }) => [id, declared]), [['claude', true], ['omp', true], ['codex', false], ['grok', false]])
  assert.deepEqual((await roles.models({ agent: 'omp' })).models, [
    { id: 'cockpit/astra', label: 'Label cockpit/astra', declared: true, tier: 3 },
    { id: 'other/new', label: 'Label other/new', declared: false, tier: null }
  ])
  const asked = () => orcaCalls.filter((call) => call.startsWith('agent models')).length
  time = 299_999
  await roles.models({ agent: 'omp' })
  assert.equal(asked(), 1)
  time = 300_000
  await roles.models({ agent: 'omp' })
  assert.equal(asked(), 2)
  await assert.rejects(roles.models({ agent: 'grok' }), /signed out/)
  await assert.rejects(roles.preview({ role: 'fix', agent: 'grok', model: 'x', tier: 1, costCap: 1 }), /signed out/)
})

test('a preview shows the change and leaves the config and the temp folder alone', needsCli, async (t) => {
  const { roles, configFile, tempDir } = await setup(t)
  const before = await readFile(configFile)
  assert.deepEqual(await roles.preview({ role: 'fix', agent: 'claude', model: 'sonnet' }), {
    chain: chain(['claude', 'sonnet']), addsModel: false, addsAgent: false, revision: await hashOf(configFile)
  })
  const moved = await roles.preview({ role: 'fix', agent: 'omp', model: 'other/new', tier: 2 })
  assert.deepEqual(moved.chain, chain(['omp', 'other/new'], ['claude', 'sonnet']))
  assert.deepEqual([moved.addsModel, moved.addsAgent], [true, false])
  const added = await roles.preview({ role: 'grade', agent: 'codex', model: 'gpt', tier: 3, costCap: 5 })
  assert.deepEqual(added.chain, chain(['codex', 'gpt'], ['claude', 'sonnet'], ['omp', 'cockpit/astra']))
  assert.deepEqual([added.addsModel, added.addsAgent], [true, true])
  assert.deepEqual(await readFile(configFile), before)
  assert.deepEqual(await readdir(tempDir), [])
})

test('an undeclared model needs a tier, an undeclared agent a cost cap', needsCli, async (t) => {
  const { roles, tempDir } = await setup(t)
  await assert.rejects(roles.preview({ role: 'fix', agent: 'omp', model: 'other/new' }), /cần chọn bậc/)
  await assert.rejects(roles.preview({ role: 'fix', agent: 'codex', model: 'gpt', tier: 2 }), /trần chi phí/)
  assert.deepEqual(await readdir(tempDir), [])
})

test('save writes what the preview showed, with and without a new model', needsCli, async (t) => {
  const { roles, saved } = await setup(t)
  const input = { role: 'fix', agent: 'codex', model: 'gpt', tier: 2, costCap: 5 }
  const shown = await roles.preview(input)
  const { rows } = await roles.save({ ...input, revision: shown.revision })
  assert.deepEqual(rows[0].chain, shown.chain)
  assert.deepEqual(roles.view().rows, rows)
  const config = await saved()
  assert.deepEqual(config.roles.fix.models, ['gpt', 'sonnet'])
  assert.deepEqual(config.roles.fix.fallback, ['claude'])
  assert.deepEqual(config.agents.codex, { costCapUsd: 5, efforts: [], probes: {}, models: [{ id: 'gpt', tier: 2 }] })

  const back = { role: 'fix', agent: 'claude', model: 'sonnet' }
  const again = await roles.preview(back)
  await roles.save({ ...back, revision: again.revision })
  assert.deepEqual((await saved()).roles.fix.fallback, ['codex'])
})

test('a config that changed since the preview is not overwritten', needsCli, async (t) => {
  const { roles, configFile } = await setup(t)
  const input = { role: 'fix', agent: 'omp', model: 'other/new', tier: 2 }
  const { revision } = await roles.preview(input)
  await writeFile(configFile, JSON.stringify({ ...fixture(), probeTtlHours: 12 }))
  const changed = await readFile(configFile)
  await assert.rejects(roles.save({ ...input, revision }), { message: 'Bảng phân vai vừa đổi ở nơi khác. Hãy xem trước lại.' })
  assert.deepEqual(await readFile(configFile), changed)
})

test('an effort range that the agent does not have is reported', needsCli, async (t) => {
  const config = fixture()
  config.agents.omp.efforts = ['low']
  config.roles.grade = role('claude', ['omp'], ['sonnet'])
  config.roles.general = role('claude', [], ['sonnet'])
  const { roles } = await setup(t, { config })
  await assert.rejects(roles.preview({ role: 'fix', agent: 'omp', model: 'cockpit/astra' }), /Mức effort của vai/)
})

test('an unknown agent or model changes nothing', needsCli, async (t) => {
  const commands = []
  const { roles } = await setup(t, { runNode: (args) => (commands.push(args[3]), runNode(args)) })
  await assert.rejects(roles.preview({ role: 'fix', agent: 'nobody', model: 'x', tier: 1 }), /Agent không có/)
  await assert.rejects(roles.preview({ role: 'fix', agent: 'omp', model: 'nothing', tier: 1 }), /Model không có/)
  await assert.rejects(roles.models({ agent: 'nobody' }), /Agent không có/)
  assert.deepEqual(commands.filter((command) => command !== 'show'), [])
})

test('bad input is refused before anything runs', async (t) => {
  let runs = 0
  const count = async () => {
    runs += 1
    return '{}'
  }
  const { roles, orcaCalls } = await setup(t, { cliFile: 'fake.cjs', runNode: count })
  const good = { role: 'fix', agent: 'omp', model: 'm', revision: 'abc' }
  const bad = [
    { role: 'boss' }, { agent: '-x' }, { agent: 'a,b' }, { agent: undefined }, { model: '--file' }, { model: 'a,b' },
    { model: 'a\nb' }, { model: '' }, { tier: 4 }, { tier: '2' }, { costCap: 0 }, { costCap: 1001 }, { costCap: NaN }
  ]
  for (const wrong of bad) {
    await assert.rejects(roles.preview({ ...good, ...wrong }), /hợp lệ|phải là/)
    await assert.rejects(roles.save({ ...good, ...wrong }), /hợp lệ|phải là/)
  }
  await assert.rejects(roles.save({ ...good, revision: '-x' }), /hợp lệ/)
  await assert.rejects(roles.models({ agent: '--agent' }), /hợp lệ/)
  assert.deepEqual([runs, orcaCalls], [0, []])
})

test('save sends each real step with the revision it was judged on', async (t) => {
  const commands = []
  let realFile
  const answer = async ([, , file, ...args]) => {
    commands.push({ isReal: file === realFile, args })
    // The copy after its first step stands for the real file after the same step.
    if (file !== realFile && args[0] === 'add-model') await writeFile(file, 'after the first step')
    return JSON.stringify(args[0] === 'show' ? { ok: true, config: fixture() } : { ok: true, revision: 'next' })
  }
  const { roles, configFile } = await setup(t, { cliFile: 'fake.cjs', runNode: answer })
  realFile = configFile
  const revision = await hashOf(configFile)
  await roles.save({ role: 'fix', agent: 'omp', model: 'other/new', tier: 2, revision })
  const set = ['set', 'fix', '--agent', 'omp', '--models', 'other/new,sonnet']
  assert.deepEqual(commands.filter(({ isReal, args }) => isReal && args[0] !== 'show').map(({ args }) => args), [
    ['add-model', 'omp', '--model', 'other/new', '--tier', '2', '--expect-revision', revision],
    [...set, '--expect-revision', createHash('sha256').update('after the first step').digest('hex')]
  ])
})

test('an unknown error, an unreadable answer and a timeout each say what happened', async (t) => {
  const answers = [
    async () => JSON.stringify({ ok: false, error: 'boom: odd' }),
    async () => 'not json',
    async () => Promise.reject(Object.assign(new Error('late'), { killed: true }))
  ]
  const expected = ['Công cụ phân vai báo lỗi: boom: odd', 'Công cụ phân vai trả lời không đọc được.', 'Công cụ phân vai không trả lời kịp.']
  for (const [index, answer] of answers.entries()) {
    const { roles } = await setup(t, { cliFile: 'fake.cjs', runNode: answer })
    await assert.rejects(roles.agents(), { message: expected[index] })
    await roles.refresh()
    assert.equal(roles.view().error, expected[index])
  }
})

test('the picked model becomes the only one of its agent; models of the fallbacks stay', needsCli, async (t) => {
  const config = fixture()
  config.agents.omp.models.push({ id: 'cockpit/sol', tier: 2 })
  config.roles.grade.models = ['cockpit/sol', 'cockpit/astra', 'sonnet']
  const { roles, saved } = await setup(t, { config })
  await roles.refresh()
  assert.deepEqual(roles.view().rows[1].chain, chain(['omp', 'cockpit/sol', 'cockpit/astra'], ['claude', 'sonnet']))
  const shown = await roles.preview({ role: 'grade', agent: 'omp', model: 'cockpit/astra' })
  assert.deepEqual(shown.chain, chain(['omp', 'cockpit/astra'], ['claude', 'sonnet']))
  await roles.save({ role: 'grade', agent: 'omp', model: 'cockpit/astra', revision: shown.revision })
  assert.deepEqual((await saved()).roles.grade.models, ['cockpit/astra', 'sonnet'])
})

test('a change made elsewhere between the two steps of a save is kept, and the save says what it did', needsCli, async (t) => {
  const made = {}
  const meddling = async (args) => {
    const answer = await runNode(args)
    if (!args.includes('add-model') || !args.includes('--expect-revision')) return answer
    const config = JSON.parse(await readFile(made.configFile, 'utf8'))
    await writeFile(made.configFile, JSON.stringify({ ...config, probeTtlHours: 12 }, null, 2))
    return answer
  }
  Object.assign(made, await setup(t, { runNode: meddling }))
  const input = { role: 'fix', agent: 'omp', model: 'other/new', tier: 2 }
  const shown = await made.roles.preview(input)
  await assert.rejects(made.roles.save({ ...input, revision: shown.revision }), /Model đã được khai báo, nhưng bước đổi vai báo lỗi: Bảng phân vai vừa đổi ở nơi khác/)
  const saved = await made.saved()
  assert.deepEqual([saved.probeTtlHours, saved.roles.fix.agent, saved.roles.fix.models], [12, 'claude', ['sonnet']])
  const again = await made.roles.preview(input)
  await made.roles.save({ ...input, revision: again.revision })
  assert.deepEqual((await made.saved()).roles.fix.models, ['other/new', 'sonnet'])
})
