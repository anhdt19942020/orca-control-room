import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  agentOf, botListHtml, botsStatusHtml, botsSummary, botText, canApply, chooseAgent, chooseEffort, chooseModel,
  effortAfter, formParts, keptTicks, modelChoices, newBotsForm, previewLines, resultHtml, saveInput, tickBots, typeSearch
} from '../panel/bots-section.js'

const hostile = '"><img src=x>'
const efforts = [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }]
const bot = (id, extra) => ({ id, name: id, agent: 'claude', paused: false, launch: { model: 'sonnet', effort: 'high' }, ...extra })
const rows = [bot('ManBot'), bot('OmpBot', { agent: 'omp', launch: null })]
const agents = [{ id: 'claude', name: 'Claude' }, { id: 'omp', name: 'OMP' }]
const pools = { claude: { models: [{ id: 'opus', label: 'Opus', efforts }, { id: 'sonnet', label: 'Sonnet', efforts }] } }
const form = (ticked, extra) => ({ ...newBotsForm(), ticked, agents, pools, ...extra })

test('the summary counts the bots, then the ticked ones', () => {
  assert.equal(botsSummary(8, 0), '8 bot')
  assert.equal(botsSummary(8, 3), 'đã chọn 3/8')
  assert.equal(botsSummary(0, 0), '')
})

test('each state of the bot list is said', () => {
  assert.match(botsStatusHtml({ ready: false, error: null, rows: [] }), /Đang đọc danh sách bot…/)
  assert.match(botsStatusHtml({ ready: true, error: '<x>', rows: [] }), /Không đọc được danh sách bot: &lt;x&gt;/)
  assert.match(botsStatusHtml({ ready: true, error: null, rows: [] }), /Chưa có bot nào trong Orca\./)
  assert.equal(botsStatusHtml({ ready: true, error: null, rows }), '')
})

test('a row says unknown or default, never a guess', () => {
  assert.equal(botText(bot('a')), 'claude · sonnet · high')
  assert.equal(botText(bot('a', { launch: null })), 'claude · model chưa rõ')
  assert.equal(botText(bot('a', { agent: null, launch: null })), 'agent chưa rõ · model chưa rõ')
  assert.equal(botText(bot('a', { agent: null })), 'agent chưa rõ · sonnet · high')
  assert.equal(botText(bot('a', { launch: { model: null, effort: 'low' } })), 'claude · model mặc định · low')
  assert.equal(botText(bot('a', { launch: { model: 'opus', effort: null } })), 'claude · opus · effort mặc định')
  assert.match(botListHtml([bot('a', { paused: true })]), /<b>a · tạm dừng<\/b>/)
})

test('the effort after the change: the chosen one, else the kept one when the model has it', () => {
  const target = { agent: 'claude', efforts, effort: '' }
  assert.equal(effortAfter(bot('a'), { ...target, effort: 'low' }), 'low')
  assert.equal(effortAfter(bot('a'), target), 'high')
  assert.equal(effortAfter(bot('a', { agent: 'omp' }), target), null)
  assert.equal(effortAfter(bot('a'), { ...target, efforts: [{ value: 'low' }] }), null)
  assert.equal(effortAfter(bot('a'), { ...target, efforts: undefined }), null)
  assert.equal(effortAfter(bot('a', { launch: null }), target), undefined)
  assert.equal(effortAfter(bot('a', { launch: null }), { ...target, efforts: [] }), null)
  assert.equal(effortAfter(bot('a', { launch: null, agent: 'omp' }), target), null)
  assert.equal(effortAfter(bot('a', { launch: { model: 'x', effort: null } }), target), null)
})

test('the shared agent is preselected until the person picks one', () => {
  assert.equal(agentOf(form(['ManBot']), rows), 'claude')
  assert.equal(agentOf(form(['ManBot', 'OmpBot']), rows), null)
  assert.equal(agentOf(form(['ManBot', 'OmpBot'], { agent: 'omp' }), rows), 'omp')
  assert.equal(agentOf(form(['OmpBot'], { agents: [agents[0]] }), rows), null)
})

test('the preview has one line per ticked bot and marks the ones that do not change', () => {
  const state = chooseModel(form(['ManBot', 'OmpBot'], { agent: 'claude' }), 'opus')
  assert.deepEqual(previewLines(state, rows), [
    'ManBot: claude · sonnet · high → claude · opus · high',
    'OmpBot: omp · model chưa rõ → claude · opus · effort mặc định'
  ])
  assert.deepEqual(previewLines(chooseModel(form(['ManBot']), 'sonnet'), rows), [
    'ManBot: claude · sonnet · high → claude · sonnet · high (không đổi)'
  ])
  assert.deepEqual(previewLines(form(['ManBot']), rows), [])
  const unread = [bot('QcBot', { launch: null })]
  assert.deepEqual(previewLines(chooseModel(form(['QcBot']), 'opus'), unread), ['QcBot: claude · model chưa rõ → claude · opus · effort chưa rõ'])
})

test('saving sends the ticked bots, and the effort only when one is chosen', () => {
  const state = chooseModel(form(['OmpBot', 'ManBot'], { agent: 'claude' }), 'opus')
  assert.deepEqual(saveInput(state, rows), { bots: ['ManBot', 'OmpBot'], agent: 'claude', model: 'opus' })
  assert.equal(saveInput(chooseEffort(state, 'low'), rows).effort, 'low')
  assert.equal('effort' in saveInput(chooseEffort(state, 'gone'), rows), false)
  assert.equal(saveInput(chooseAgent(state, 'omp'), rows), null)
})

test('applying needs ticks, an agent, a model of its pool and no save under way', () => {
  const ready = chooseModel(form(['ManBot']), 'opus')
  assert.equal(canApply(ready, rows), true)
  assert.equal(canApply(form(['ManBot']), rows), false)
  assert.equal(canApply(tickBots(ready, []), rows), false)
  assert.equal(canApply(chooseModel(form(['ManBot']), 'gone'), rows), false)
  assert.equal(canApply({ ...ready, saving: true }, rows), false)
})

test('ticks of bots that left are dropped', () => {
  assert.deepEqual(keptTicks(['gone', 'ManBot'], rows), ['ManBot'])
})

test('a long pool is searched: eight matches at most, and the ticked model stays in sight', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ id: `gpt-${i}`, label: `GPT ${i}`, efforts: [] }))
  assert.equal(modelChoices(many.slice(0, 8), '', null).shown.length, 8)
  assert.deepEqual(modelChoices(many, '', null), { shown: many.slice(0, 8), more: 12, none: false })
  assert.equal(modelChoices(many, '', 'gpt-19').shown[0], many[19])
  assert.equal(modelChoices(many, '', 'gpt-19').more, 11)
  assert.equal(modelChoices(many, 'gpt', null).shown.length, 8)
  assert.equal(modelChoices(many, 'gpt', null).more, 12)
  assert.deepEqual(modelChoices(many, 'zzz', 'gpt-19'), { shown: [many[19]], more: 0, none: true })

  const state = typeSearch(form(['ManBot'], { pools: { claude: { models: many } } }), 'gpt')
  const parts = formParts(state, rows)
  assert.match(parts.search, /Tìm trong 20 model…/)
  assert.match(parts.models, /còn 12 model nữa, gõ để lọc/)
  assert.equal(formParts(form(['ManBot']), rows).search, '')
})

test('effort choices start with keeping it, and are absent for a model without efforts', () => {
  assert.match(formParts(chooseModel(form(['ManBot']), 'opus'), rows).effort, /value=""><span>Giữ nguyên.*Low.*High/)
  const plain = { claude: { models: [{ id: 'm', label: 'm', efforts: [] }] } }
  assert.equal(formParts(chooseModel(form(['ManBot'], { pools: plain }), 'm'), rows).effort, '')
})

test('the result names each bot that failed', () => {
  assert.match(resultHtml({ saved: 2, failures: [] }), /role="status">Đã đổi 2 bot\./)
  assert.match(resultHtml({ saved: 1, failures: [{ name: 'A', error: 'x' }, { name: 'B', error: 'y' }] }), /Đã đổi 1 bot\.<\/p>.*A: x<\/p>.*B: y<\/p>/)
  assert.doesNotMatch(resultHtml({ saved: 0, failures: [{ name: 'A', error: 'x' }] }), /Đã đổi/)
  assert.match(resultHtml({ error: 'timeout' }), /role="alert">timeout<\/p>.*Một số bot có thể đã đổi/)
  assert.equal(resultHtml(null), '')
})

test('outside text is never read as HTML', () => {
  const evil = bot(hostile, { agent: hostile, launch: { model: hostile, effort: hostile } })
  const entry = { id: hostile, label: `${hostile}!`, efforts: [{ value: hostile, label: hostile }] }
  const state = form([hostile], { agents: [{ id: hostile, name: hostile }], pools: { [hostile]: { models: [entry] } }, model: hostile })
  const pages = [
    botListHtml([evil]),
    ...Object.values(formParts(state, [evil])),
    formParts({ ...state, agentsError: hostile, pools: { [hostile]: { error: hostile } } }, [evil]).models,
    resultHtml({ saved: 0, failures: [{ name: hostile, error: hostile }] }),
    resultHtml({ error: hostile }),
    botsStatusHtml({ ready: true, error: hostile, rows: [] })
  ]
  pages.forEach((html) => assert.doesNotMatch(html, /<img/))
})

test('the bot section is in the settings tab, after the roles', async () => {
  const html = await readFile(new URL('../panel/index.html', import.meta.url), 'utf8')
  assert.ok(html.indexOf('id="bots-section"') > html.indexOf('id="roles-section"'))
  assert.ok(html.indexOf('id="roles-section"') > html.indexOf('<div id="settings"'))
})
