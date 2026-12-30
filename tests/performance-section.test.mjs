import assert from 'node:assert/strict'
import { test } from 'node:test'
import { performanceHtml, performanceSummary } from '../panel/performance-section.js'

const performance = (extra) => ({
  ready: true, error: null, completed: 20, open: 2,
  firstTry: { hit: 16, of: 20 }, mean: { ms: 7500000, of: 5 }, autonomy: { hit: 18, of: 22, missing: 0 }, questions: 7,
  tokens: { total: 1200000000, input: 1000, cacheWrite: 2000, cacheRead: 3000, output: 4000 }, ...extra
})

test('each figure shows with its counts', () => {
  const html = performanceHtml(performance())
  for (const part of ['>20<', '80% · 16/20', '2 giờ 05 phút', '· 5 task có đủ mốc', '>7<', '1,2 tỷ', 'đầu vào mới 1.000 · ghi cache 2.000 · đọc cache 3.000 · đầu ra 4.000', '82% · 18/22 task', '2 task đang làm chưa được tính']) {
    assert.ok(html.includes(part), part)
  }
  assert.equal(performanceSummary(performance()), '20 task · 1,2 tỷ token')
})

test('a figure without data says so and is never zero percent', () => {
  const empty = performance({ completed: null, open: 0, firstTry: { hit: 0, of: 0 }, mean: null, autonomy: { hit: 0, of: 0, missing: 0 }, questions: null, tokens: null })
  const html = performanceHtml(empty)
  assert.equal(html.match(/Chưa đủ dữ liệu/g).length, 6)
  assert.doesNotMatch(html, />0|NaN|chưa được tính/)
  assert.equal(performanceSummary(empty), '')
  assert.equal(performanceSummary(performance({ completed: 0, tokens: null })), 'chưa có task')
})

test('loading and failure each say so', () => {
  assert.match(performanceHtml(performance({ ready: false })), /Đang đọc sổ nghiệm thu…/)
  assert.match(performanceHtml(performance({ ready: false, error: '<x>' })), /Không đọc được: &lt;x&gt;/)
  assert.equal(performanceSummary(performance({ ready: false })), '')
  assert.equal(performanceSummary(performance({ ready: false, error: '<x>' })), 'không đọc được')
})

test('tasks that do not tell about help are named at the autonomy figure only', () => {
  const html = performanceHtml(performance({ open: 0, autonomy: { hit: 0, of: 0, missing: 3 } }))
  assert.match(html, /title="3 task không ghi số lần can thiệp[^"]*"><span>Mức tự chủ<\/span><b><span class="muted">Chưa đủ dữ liệu/)
  assert.doesNotMatch(html, /footnote">3 task/)
})
