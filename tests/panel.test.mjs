import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { chartPoints } from '../panel/cpu-chart.js'
import { cpuHeadHtml } from '../panel/cpu-section.js'
import { durationText, queueErrorHtml, queueListHtml, queueSummary } from '../panel/host-queue-section.js'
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

test('the newest chart point is at the right edge and only 60 are drawn', () => {
  const points = chartPoints(Array(62).fill(100), 590, 106)
  assert.equal(points.length, 60)
  assert.equal(points[0].x, 0)
  assert.deepEqual(points.at(-1), { x: 590, y: 3 })
})
