import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { cpuHeadHtml } from '../panel/cpu-section.js'
import { queueErrorHtml, queueListHtml, queueSummary } from '../panel/host-queue-section.js'
import { durationText, tokensText } from '../panel/html.js'
import { machineHtml } from '../panel/machine-section.js'
import { modelsErrorHtml, modelsHtml, modelsSummary } from '../panel/models-section.js'
import { sessionsErrorHtml, sessionsNoteHtml, sessionsSummary } from '../panel/sessions-section.js'
import { cpuLoad } from '../src/cpu.mjs'

const job = (extra) => ({ id: '1', project: 'shop', branch: 'main', label: 'npm test', state: 'running', elapsedMs: 1560000, ...extra })
const queue = (jobs, extra) => ({ ready: true, error: null, counts: null, jobs, ...extra })

test('CPU load is the share of all cores, with user, system and idle adding up to 100', () => {
  const before = [{ user: 0, nice: 0, sys: 0, idle: 0, irq: 0 }, { user: 100, nice: 0, sys: 100, idle: 100, irq: 9 }]
  const after = [{ user: 50, nice: 0, sys: 30, idle: 20, irq: 0 }, { user: 130, nice: 0, sys: 110, idle: 160, irq: 9 }]
  assert.deepEqual(cpuLoad(before, after), { total: 60, user: 40, system: 20, idle: 40 })
  assert.equal(cpuLoad(before, before), null)
})

test('the header shows the same figures as before, without a row per core', () => {
  const html = cpuHeadHtml({ load: { total: 85.4, user: 41.8, system: 43.8, idle: 14.4 }, cores: 12 }, { threads: 6634, processes: 541 })
  for (const part of ['85%', '12 cores', '41.8%', '43.8%', '14.4%', '6,634', '541']) assert.ok(html.includes(part), part)
  assert.doesNotMatch(html, /C1\b|C12\b/)
  assert.match(html, /<small>CPU <\/small>85%/)
  assert.match(html, /title="12 luồng logic theo hệ điều hành"/)
})

test('the load has a word', () => {
  const word = (total) => cpuHeadHtml({ load: { total, user: 0, system: 0, idle: 0 }, cores: 4 }, null).match(/tải (thấp|vừa|cao)/)[0]
  assert.deepEqual([49, 50, 79, 80].map(word), ['tải thấp', 'tải vừa', 'tải vừa', 'tải cao'])
})

test('the queue comes third, after the machine and the sessions, and there is no quota', async () => {
  const html = await readFile(new URL('../panel/index.html', import.meta.url), 'utf8')
  const places = ['id="machine"', 'id="sessions-list"', 'id="queue-list"', 'id="performance"', 'id="models"'].map((id) => html.indexOf(id))
  assert.deepEqual(places, [...places].sort((a, b) => a - b))
  assert.doesNotMatch(html, /quota|hạn mức/i)
})

test('the page has two tabs, and the chart and the queue are on the first', async () => {
  const html = await readFile(new URL('../panel/index.html', import.meta.url), 'utf8')
  assert.match(html, /id="cpu-chart"/)
  assert.match(html, /id="queue-list"/)
  assert.match(html, /role="tablist"/)
  assert.ok(html.indexOf('id="queue-list"') < html.indexOf('<div id="settings" class="tab-panel" role="tabpanel" aria-labelledby="tab-settings" hidden>'))
})

test('real, estimated and unknown progress look different', () => {
  const real = queueListHtml(queue([job({ percent: 68, estimated: false })]))
  assert.match(real, />68%</)
  assert.match(real, /đang chạy 26 phút/)
  const estimated = queueListHtml(queue([job({ percent: 40, estimated: true })]))
  assert.match(estimated, />~40%</)
  assert.match(estimated, /Ước tính theo các lần chạy trước/)
  const unknown = queueListHtml(queue([job({})]))
  assert.doesNotMatch(unknown, /%|progressbar/)
})

test('a waiting row shows how long and why', () => {
  const waiting = queue([job({ state: 'waiting', elapsedMs: 240000, reason: 'CPU bận 98%' })])
  const html = queueListHtml(waiting)
  assert.match(html, /đang chờ 4 phút · CPU bận 98%/)
  assert.equal(queueSummary(waiting), '0 đang chạy · 1 đang chờ')
})

test('outside text is never read as HTML', () => {
  const hostile = '"><img src=x>'
  for (const field of ['label', 'project', 'branch', 'reason']) {
    const html = queueListHtml(queue([job({ state: 'waiting', reason: 'x', [field]: hostile })]))
    assert.doesNotMatch(html, /<img/, field)
    assert.match(html, /&quot;&gt;&lt;img src=x&gt;/, field)
  }
})

test('loading, empty and failed queues each say so', () => {
  assert.match(queueListHtml(queue([], { ready: false })), /Đang đọc hàng chờ/)
  assert.match(queueListHtml(queue([])), /Không có lệnh nào/)
  assert.equal(queueErrorHtml(queue([], { error: '<hỏng>' })), 'Không đọc được hàng chờ: &lt;hỏng&gt;')
  assert.equal(queueErrorHtml(queue([])), '')
})

test('durations read as seconds, minutes, then hours', () => {
  assert.equal(durationText(45999), '45 giây')
  assert.equal(durationText(60000), '1 phút')
  assert.equal(durationText(3900000), '1 giờ 05 phút')
})

test('memory and disk show numbers, and a nearly full drive says so in words', () => {
  const html = machineHtml({ memory: { usedPercent: 84, freeGb: 5.13 }, disk: { activePercent: 61, drives: [{ name: 'C:', freeGb: 149.8, low: false }, { name: 'D:', freeGb: 12, low: true }] } })
  for (const part of ['84% · còn 5,1 GB', 'bận 61%', '>C còn 150 GB</span> · <span', 'D còn 12 GB, sắp đầy']) assert.ok(html.includes(part), part)
  assert.match(machineHtml({ memory: { usedPercent: 50, freeGb: 1 }, disk: null }), /Chưa có số liệu ổ đĩa mới/)
})

test('a disk without a busy percentage shows free space and latency, and no bar', () => {
  const shown = (latencyMs) => machineHtml({ memory: { usedPercent: 50, freeGb: 1 }, disk: { activePercent: null, latencyMs, drives: [{ name: 'Data', freeGb: 158.7, low: false }] } })
  assert.match(shown(0.1), /Data còn 159 GB.*trễ 0,1 ms/)
  assert.doesNotMatch(shown(0.1), /bận|aria-label="Ổ đĩa"/)
  assert.doesNotMatch(shown(null), /trễ/)
})

test('one advice line says what the load allows', () => {
  const advised = (advice) => machineHtml({ memory: { usedPercent: 50, freeGb: 8 }, disk: null, advice })
  assert.match(advised({ level: 'hold', reasons: ['CPU cao kéo dài', '<RAM>'], cpuMean: 91 }), /advice hold">⚠ Hạn chế mở thêm · CPU cao kéo dài, &lt;RAM&gt;</)
  assert.match(advised({ level: 'ok', reasons: [], cpuMean: 41.6 }), />Chưa thấy quá tải · CPU trung bình 60 giây 42%</)
  assert.match(advised({ level: 'unknown', reasons: [], cpuMean: null }), />Đang đo tải, cần khoảng 1 phút</)
  assert.doesNotMatch(advised(undefined), /advice/)
})

test('the sessions header counts sessions and pull requests apart', () => {
  const rows = [{ isSession: true }, { isSession: true }, { isSession: false }]
  assert.equal(sessionsSummary({ ready: true, rows }), '2 phiên · 1 PR')
  assert.equal(sessionsSummary({ ready: true, rows: rows.slice(0, 1) }), '1 phiên')
  assert.equal(sessionsSummary({ ready: false, rows: [] }), '')
})

test('sessions and models say when they load, are empty or fail', () => {
  assert.match(sessionsNoteHtml({ ready: false, error: null, rows: [] }), /Đang đọc phiên/)
  assert.match(sessionsNoteHtml({ ready: true, error: null, rows: [] }), /Không có phiên nào cần để ý\./)
  assert.equal(sessionsErrorHtml({ error: '<x>' }), 'Không đọc được phiên: &lt;x&gt;')
  assert.equal(sessionsErrorHtml({ error: null }, '<y>'), 'Không mở được: &lt;y&gt;')
  assert.equal(sessionsErrorHtml({ error: null }), '')
  assert.match(modelsHtml({ ready: false, error: null, models: [] }), /Đang đọc nhật ký/)
  assert.match(modelsHtml({ ready: true, error: null, models: [] }), /chưa trả lời lần nào/)
  assert.match(modelsHtml({ ready: true, error: 'x', models: [{ name: 'Opus 5.6', percent: 66, messages: 1 }] }), /66%/, 'a failed scan keeps the last shares')
  assert.equal(modelsHtml({ ready: true, error: 'x', models: [] }), '')
  assert.equal(modelsErrorHtml({ error: '<x>' }), 'Không đọc được nhật ký Claude: &lt;x&gt;')
})

test('the folded models section names the largest share', () => {
  const models = [{ name: 'Haiku 5.5', percent: 3 }, { name: 'Opus 5.6', percent: 67 }]
  assert.equal(modelsSummary({ ready: true, models }), 'Opus 5.6 67%')
  assert.equal(modelsSummary({ ready: true, models: [] }), '')
  assert.doesNotMatch(modelsHtml({ ready: true, error: null, models: [{ name: '"><img src=x>', percent: 1, messages: 1 }] }), /<img/)
})

test('large counts are shortened in Vietnamese', () => {
  assert.deepEqual([950, 12000, 999600, 3400000, 1200000000].map(tokensText), ['950', '12 nghìn', '1 triệu', '3,4 triệu', '1,2 tỷ'])
})

test('the queue shows exactly this for one running and one waiting command', () => {
  const jobs = [
    job({ id: 'a', percent: 40, estimated: true }),
    job({ id: 'b', branch: null, state: 'waiting', elapsedMs: 240000, reason: 'CPU bận 98%' })
  ]
  assert.equal(queueListHtml(queue(jobs)), '<ul><li class="running"><div class="line"><b class="project">shop</b><span class="branch">main</span><b class="percent muted" title="Ước tính theo các lần chạy trước">~40%</b></div><div class="command" title="npm test">npm test</div><div class="bar estimated" role="progressbar" aria-label="Tiến độ ước tính" aria-valuemin="0" aria-valuemax="100" aria-valuenow="40"><i style="width:40%"></i></div><div class="status">đang chạy 26 phút</div></li><li class="waiting"><div class="line"><b class="project">shop</b></div><div class="command" title="npm test">npm test</div><div class="status">đang chờ 4 phút · CPU bận 98%</div></li></ul>')
  assert.equal(queueSummary(queue(jobs)), '1 đang chạy · 1 đang chờ')
})

test('no file of the plugin reads or shows a usage limit of a provider', async () => {
  const root = new URL('../', import.meta.url)
  const names = (await Promise.all(['src/', 'panel/'].map(async (folder) => (await readdir(new URL(folder, root))).map((name) => folder + name)))).flat()
  for (const name of names) {
    const content = await readFile(new URL(name, root), 'utf8')
    assert.doesNotMatch(content, /quota|hạn mức|rate.?limit|usage.?limit|fetch\(|https?\.(?:get|request)/i, name)
  }
})

test('a lost connection to the session logs is said, with its reason', () => {
  assert.match(sessionsErrorHtml({ error: null, detailsError: '<x>' }), /Mất kết nối với nhật ký phiên.*: &lt;x&gt;/)
})
