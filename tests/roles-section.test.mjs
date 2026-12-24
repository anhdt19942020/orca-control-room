import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  canSave, chooseAgent, chooseModel, editorHtml, editorParts, matchingModels, openEditor, previewInput,
  roleBlockHtml, roleShellsHtml, rolesStatusHtml, rolesSummary, typeCostCap, typeSearch
} from '../panel/roles-section.js'

const hostile = '"><img src=x>'
const row = (role, ...chain) => ({ role, chain: chain.map(([agent, model]) => ({ agent, model })), lastModel: null })
const roles = (extra) => ({
  ready: true, error: null, missing: false,
  rows: [row('fix', ['claude', 'anthropic/claude-sonnet-5-6']), row('grade', ['omp', 'cockpit/gpt-6.3-astra'])], ...extra
})
const model = (id, declared, label = id) => ({ id, label, declared, tier: declared ? 2 : null })
const agents = [{ id: 'omp', name: 'OMP', declared: true }, { id: 'agy', name: 'Antigravity', declared: false }]
const many = Array.from({ length: 20 }, (_, i) => model(`cockpit/gpt-${i}`, false, `GPT ${i}`))
const editor = (extra) => ({
  ...openEditor('grade', row('grade', ['omp', 'm'])),
  agents,
  pools: { omp: { models: [model('cockpit/astra', true, 'Astra'), ...many] }, agy: { models: [model('helium', false)] } },
  ...extra
})

test('the closed section names the model that writes and the one that reviews', () => {
  assert.equal(rolesSummary(roles()), 'code claude-sonnet-5-6 · review gpt-6.3-astra')
  assert.equal(rolesSummary(roles({ rows: [row('fix', ['claude', null])] })), 'code chưa có model · review chưa có model')
  assert.equal(rolesSummary(roles({ ready: false })), '')
  assert.equal(rolesSummary(roles({ missing: true })), '')
})

test('each state of the role table is said', () => {
  assert.match(rolesStatusHtml(roles({ ready: false })), /Đang đọc bảng phân vai…/)
  assert.match(rolesStatusHtml(roles({ missing: true })), /Chưa có bảng phân vai\. Chạy \/man:worker-setup trong chat để tạo\./)
  assert.match(rolesStatusHtml(roles({ error: '<x>' })), /Không đọc được bảng phân vai: &lt;x&gt;/)
  assert.equal(rolesStatusHtml(roles()), '')
})

test('the three roles come in order, each with a button that says whether it is open', () => {
  const html = roleShellsHtml()
  const places = ['Viết code', 'Review', 'Dò mã'].map((name) => html.indexOf(`<b>${name}</b>`))
  assert.ok(places.every((place) => place >= 0))
  assert.deepEqual(places, [...places].sort((a, b) => a - b))
  assert.equal(html.match(/aria-expanded="false"/g).length, 3)
})

test('a role block shows the primary and then the fallbacks', () => {
  const html = roleBlockHtml(row('fix', ['claude', 'sonnet'], ['omp', 'astra'], ['agy', null]))
  assert.match(html, /<p>claude · sonnet<\/p>/)
  assert.match(html, /dự phòng: omp · astra → agy · chưa có model/)
  assert.match(roleBlockHtml(row('fix', ['claude', null])), /claude · chưa có model.*không có dự phòng/)
})

test('the editor starts on the current agent with no model ticked', () => {
  const state = openEditor('grade', row('grade', ['omp', 'm']))
  assert.equal(state.agent, 'omp')
  assert.equal(state.model, null)
  assert.match(editorParts(state).agents, /Đang đọc danh sách agent/)
  assert.match(editorParts(state).declared, /Đang đọc kho model của Orca…/)
})

test('a failed pool says why, and an undeclared agent is marked', () => {
  assert.match(editorParts(editor({ pools: { omp: { error: 'signed <out>' } } })).declared, /signed &lt;out&gt;/)
  assert.match(editorParts(editor()).agents, /Antigravity <small class="muted">chưa khai báo<\/small>/)
})

test('declared models are listed, the others only by search', () => {
  const parts = editorParts(editor())
  assert.match(parts.declared, /cockpit\/astra <small class="muted">Astra<\/small>/)
  assert.doesNotMatch(parts.declared, /gpt-/)
  assert.match(parts.search, /Tìm trong 21 model…/)
  assert.equal(parts.found, '')
})

test('the search wants every word, in the id or the label, whatever the case', () => {
  const pool = [model('a/kimi-k3', false, 'Kimi Thinking'), model('b/kimi', false), model('c/kimi-k3', true)]
  assert.deepEqual(matchingModels(pool, 'THINK  kimi').map((m) => m.id), ['a/kimi-k3'])
  assert.deepEqual(matchingModels(pool, 'kimi').map((m) => m.id), ['a/kimi-k3', 'b/kimi'])
  assert.deepEqual(matchingModels(pool, '  '), [])
})

test('at most eight matches show and the rest are counted', () => {
  const found = editorParts(typeSearch(editor(), 'gpt')).found
  assert.equal(found.match(/type="radio"/g).length, 8)
  assert.match(found, /còn 12 model khớp, gõ thêm để lọc/)
  assert.doesNotMatch(editorParts(typeSearch(editor(), 'gpt 19')).found, /còn/)
  assert.match(editorParts(typeSearch(editor(), 'zzz')).found, /Không có model nào khớp/)
})

test('a ticked model stays in the list when the search no longer matches it', () => {
  const state = typeSearch(chooseModel(editor(), 'cockpit/gpt-19'), 'zzz')
  assert.match(editorParts(state).found, /value="cockpit\/gpt-19"/)
})

test('a tier is asked only for an undeclared model, a cost cap only for an undeclared agent', () => {
  const declared = chooseModel(editor(), 'cockpit/astra')
  assert.equal(editorParts(declared).extra, '')
  assert.deepEqual(previewInput(declared), { role: 'grade', agent: 'omp', model: 'cockpit/astra' })

  const newModel = chooseModel(editor(), 'cockpit/gpt-1')
  assert.match(editorParts(newModel).extra, /Hạng.*1 nhẹ.*2 vừa.*3 mạnh.*chạy thử/)
  assert.doesNotMatch(editorParts(newModel).extra, /Trần chi phí/)
  assert.deepEqual(previewInput(newModel), { role: 'grade', agent: 'omp', model: 'cockpit/gpt-1', tier: 2 })

  const newAgent = chooseModel(chooseAgent(editor(), 'agy'), 'helium')
  assert.match(editorParts(newAgent).extra, /Trần chi phí \(USD\)/)
  assert.equal(previewInput(newAgent).costCap, 10)
  for (const cost of ['', '0', '1001', 'x']) {
    assert.equal(previewInput(typeCostCap(newAgent, cost)), null, cost)
    assert.match(editorParts(typeCostCap(newAgent, cost)).preview, /từ 1 đến 1000 USD/)
  }
})

test('saving needs a preview without error, and any new choice drops the preview', () => {
  const preview = { chain: [{ agent: 'omp', model: 'cockpit/astra' }, { agent: 'claude', model: 'sonnet' }], revision: 'r' }
  const ready = { ...chooseModel(editor(), 'cockpit/astra'), preview }
  assert.equal(canSave(editor()), false)
  assert.equal(canSave({ ...ready, preview: { error: 'x' } }), false)
  assert.equal(canSave({ ...ready, saving: true }), false)
  assert.equal(canSave(ready), true)
  assert.match(editorParts(ready).preview, /Sau khi lưu: omp · cockpit\/astra → dự phòng claude · sonnet/)
  assert.match(editorHtml(ready), /data-action="save" aria-disabled="false"/)
  assert.match(editorHtml(editor()), /data-action="save" aria-disabled="true"/)
  for (const next of [chooseModel(ready, 'cockpit/gpt-1'), chooseAgent(ready, 'agy'), typeCostCap(ready, '5')]) {
    assert.equal(canSave(next), false)
  }
  assert.equal(canSave(typeSearch(ready, 'g')), true)
})

test('outside text is never read as HTML', () => {
  const preview = { chain: [{ agent: hostile, model: hostile }, { agent: hostile, model: hostile }] }
  const state = {
    ...openEditor('fix', row('fix', [hostile, null])),
    agents: [{ id: hostile, name: hostile, declared: false }],
    pools: { [hostile]: { models: [model(hostile, true, `${hostile}!`), model(`${hostile}2`, false, hostile)] } },
    search: 'img',
    preview,
    saveError: hostile
  }
  const pages = [
    editorHtml(state),
    editorHtml({ ...state, preview: { error: hostile }, agentsError: hostile, pools: { [hostile]: { error: hostile } } }),
    roleBlockHtml(row('fix', [hostile, hostile], [hostile, hostile])),
    rolesSummary(roles({ rows: [row('fix', [hostile, hostile])] })),
    rolesStatusHtml(roles({ error: hostile }))
  ]
  pages.forEach((html) => assert.doesNotMatch(html, /<img/))
})

test('the roles section is the last one and is folded at first', async () => {
  const html = await readFile(new URL('../panel/index.html', import.meta.url), 'utf8')
  assert.ok(html.indexOf('id="roles"') > html.indexOf('id="models"'))
  assert.match(html, /<details id="roles">/)
})

test('other models of the role on the same agent are named, because the harness picks among them', () => {
  const html = roleBlockHtml({ chain: [{ agent: 'omp', model: 'a/sol', others: ['a/<astra>'] }, { agent: 'claude', model: 'sonnet', others: [] }] })
  assert.match(html, /omp · a\/sol \(hoặc a\/&lt;astra&gt; tùy hạng việc\)/)
  assert.match(html, /dự phòng: claude · sonnet</)
})
