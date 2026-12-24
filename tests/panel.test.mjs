import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { cpuHeadHtml } from '../panel/cpu-section.js'
import { queueErrorHtml, queueListHtml, queueSummary } from '../panel/host-queue-section.js'
import { durationText } from '../panel/html.js'
import { machineHtml } from '../panel/machine-section.js'
import { modelsErrorHtml, modelsHtml } from '../panel/models-section.js'
import { sessionsErrorHtml, sessionsListHtml, sessionsSummary } from '../panel/sessions-section.js'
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
})

test('the page has the chart and the queue and no tab bar', async () => {
  const html = await readFile(new URL('../panel/index.html', import.meta.url), 'utf8')
  assert.match(html, /id="cpu-chart"/)
  assert.match(html, /id="queue-list"/)
  assert.doesNotMatch(html, /tablist/)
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
  for (const part of ['84% · còn 5.1 GB', 'bận 61%', 'C: còn 150 GB', 'D: còn 12 GB, sắp đầy']) assert.ok(html.includes(part), part)
  assert.match(machineHtml({ memory: { usedPercent: 50, freeGb: 1 }, disk: null }), /Chưa có số liệu ổ đĩa mới/)
})

const session = (kind, extra) => ({ kind, project: 'shop', name: 'cart', agent: 'claude', task: 'sửa giỏ hàng', elapsedMs: 180000, ...extra })

test('each session state has its own words', () => {
  const rows = [session('needs-you'), session('failed-checks', { failed: 1, total: 3 }), session('working', { agent: 'omp' }), session('interrupted'), session('finished')]
  const html = sessionsListHtml({ ready: true, error: null, rows })
  for (const part of ['cần bạn · chờ 3 phút', '1/3 kiểm tra lỗi', 'đang làm 3 phút · omp', 'bị ngắt 3 phút trước', 'xong 3 phút trước']) assert.ok(html.includes(part), part)
  assert.match(sessionsListHtml({ ready: true, error: null, rows: [session('working', { elapsedMs: null })] }), />đang làm</)
  assert.match(sessionsSummary({ ready: true, rows }), /1 cần bạn<\/b> · 1 PR lỗi · 1 đang làm/)
  assert.equal(sessionsSummary({ ready: true, rows: [session('finished')] }), '0 đang làm')
})

test('sessions and models say when they load, are empty or fail', () => {
  assert.match(sessionsListHtml({ ready: false, error: null, rows: [] }), /Đang đọc phiên/)
  assert.match(sessionsListHtml({ ready: true, error: null, rows: [] }), /Không có phiên nào/)
  assert.equal(sessionsErrorHtml({ error: '<x>' }), 'Không đọc được phiên: &lt;x&gt;')
  assert.match(modelsHtml({ ready: false, error: null, models: [] }), /Đang đọc nhật ký/)
  assert.match(modelsHtml({ ready: true, error: null, models: [] }), /chưa trả lời lần nào/)
  assert.match(modelsHtml({ ready: true, error: 'x', models: [{ name: 'Opus 5.6', percent: 66, messages: 1 }] }), /66%/, 'a failed scan keeps the last shares')
  assert.equal(modelsHtml({ ready: true, error: 'x', models: [] }), '')
  assert.equal(modelsErrorHtml({ error: '<x>' }), 'Không đọc được nhật ký Claude: &lt;x&gt;')
})

test('text from sessions and logs is never read as HTML', () => {
  const hostile = '"><img src=x>'
  for (const field of ['project', 'name', 'task', 'agent']) {
    const html = sessionsListHtml({ ready: true, error: null, rows: [session('working', { [field]: hostile })] })
    assert.doesNotMatch(html, /<img/, field)
    assert.match(html, /&lt;img src=x&gt;/, field)
  }
  assert.doesNotMatch(modelsHtml({ ready: true, error: null, models: [{ name: hostile, percent: 1, messages: 1 }] }), /<img/)
})
