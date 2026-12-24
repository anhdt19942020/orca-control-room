import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeFilter, ageText, filterItems, rowHtml, visibleRows } from '../panel/session-rows.js'

const row = (group, extra) => ({
  id: 'a', isSession: true, isRunning: ['working', 'warning', 'disconnected'].includes(group), group, project: 'shop', label: 'cart', agent: 'claude', elapsedMs: 180000, main: 'sửa giỏ hàng', full: 'sửa giỏ hàng cho đủ',
  step: null, context: null, tests: null, edits: null, model: null, idleMs: null, warnings: [], pull: null, canOpen: true, ...extra
})

const text = (html) => html.replace(/<[^>]*>/g, '')
const facts = (group, extra) => text(rowHtml(row(group, extra)).split('<span class="row-facts">')[1])
const time = (group, extra) => rowHtml(row(group, extra)).match(/<span class="row-time">([^<]*)</)[1]
const action = (group, extra) => rowHtml(row(group, extra)).match(/class="row-act"[^>]*>([^<]*)</)?.[1] ?? null

test('ages read in one unit', () => {
  assert.deepEqual([45999, 180000, 7500000, 47 * 3600000, 72 * 3600000].map(ageText), ['dưới 1 phút', '3 phút', '2 giờ', '47 giờ', '3 ngày'])
})

test('each group says its time and its state in words', () => {
  const expected = {
    'needs-you': ['chờ 3 phút', 'cần bạn'], failed: ['3 phút trước', 'lỗi'], warning: ['3 phút', 'cảnh báo · đang làm'], review: ['3 phút trước', 'chờ review'],
    working: ['3 phút', 'đang làm'], interrupted: ['3 phút trước', 'bị ngắt'], disconnected: ['3 phút', 'mất kết nối'], done: ['3 phút trước', 'đã xong']
  }
  Object.entries(expected).forEach(([group, [when, state]]) => assert.deepEqual([time(group), facts(group)], [when, state], group))
  assert.equal(time('working', { elapsedMs: null }), '')
  assert.equal(facts('working', { step: 'Chạy test' }), 'Chạy test')
})

test('the third line lists only what is known, in order of importance', () => {
  const full = {
    step: 'Sửa code', tests: { passed: 42, total: 48 }, context: { percent: 64, level: 'raised', tokens: 376000, limit: 588000, window: 1000000, compactions: 1 },
    edits: { added: 320, removed: 124, files: 8 }, agent: 'omp', idleMs: 480000, model: 'Opus 5.6', warnings: [{ text: 'sửa chồng file a.js', detail: 'phiên b cũng ghi a.js' }]
  }
  assert.equal(facts('needs-you', full), 'cần bạn · Sửa code · sửa chồng file a.js · 42/48 đạt · Ctx 64% · +320 −124 · omp · Opus 5.6')
  const html = rowHtml(row('needs-you', full))
  assert.match(html, /title="376\.000 \/ 588\.000 token · tự nén ở 588\.000 · cửa sổ 1\.000\.000 · đã nén 1 lần"/)
  assert.match(html, /title="8 file, do phiên này ghi bằng công cụ sửa file"/)
  assert.match(html, /class="context raised"/)
  assert.match(facts('review', { edits: full.edits }), /· 8 file$/)
  assert.equal(facts('working', { context: { ...full.context, percent: null } }), 'đang làm')
})

test('the time since the last activity shows only where it tells something', () => {
  assert.match(facts('working', { idleMs: 120000 }), /hoạt động cuối 2 phút trước/)
  assert.doesNotMatch(facts('working', { idleMs: 119000 }), /hoạt động cuối/)
  assert.match(facts('disconnected', { idleMs: 1000 }), /hoạt động cuối dưới 1 phút trước/)
  assert.doesNotMatch(facts('done', { idleMs: 3600000 }), /hoạt động cuối/)
})

test('the warning already in the main line is not said twice, and every detail is in the tooltip', () => {
  const warnings = [{ text: 'có thể bị kẹt', detail: 'im lặng 6 phút' }, { text: 'sửa chồng file a.js', detail: 'phiên b' }]
  assert.equal(facts('warning', { warnings }), 'cảnh báo · đang làm · sửa chồng file a.js')
  assert.match(rowHtml(row('warning', { warnings })), /<li [^>]*title="im lặng 6 phút\nphiên b"/)
})

test('a row offers an action only with a target', () => {
  const pull = { number: 7, state: 'open', failed: 0, total: 2, url: 'https://github.com/o/r/pull/7' }
  assert.equal(action('needs-you'), 'Trả lời ↗')
  assert.equal(action('needs-you', { canOpen: false }), null)
  assert.equal(action('failed', { pull: { ...pull, failed: 1 } }), 'Xem kiểm tra ↗')
  assert.match(rowHtml(row('failed', { pull: { ...pull, failed: 1, state: 'merged' } })), /data-url="https:\/\/github\.com\/o\/r\/pull\/7\/checks"/)
  assert.equal(action('review', { pull }), 'Xem diff ↗')
  assert.match(rowHtml(row('review', { pull })), /pull\/7\/files"/)
  assert.equal(action('review', { pull: { ...pull, state: 'merged' } }), null)
  for (const url of ['http://x.test/1', 'javascript:alert(1)', '', null]) assert.equal(action('failed', { pull: { ...pull, failed: 1, url } }), null, String(url))
})

test('only a row that can be opened has the open button', () => {
  const open = rowHtml(row('working'))
  assert.match(open, /<li [^>]*data-open/)
  assert.match(open, /<button type="button" class="row-top row-open"[^>]*title="Mở phiên"/)
  assert.doesNotMatch(rowHtml(row('failed', { canOpen: false })), /data-open|<button/)
})

test('the same row gives the same html, so it can be left alone', () => {
  assert.equal(rowHtml(row('working')), rowHtml(row('working')))
})

test('text from sessions is never read as HTML', () => {
  const hostile = '"><img src=x>'
  const warning = { text: hostile, detail: hostile }
  const pull = { number: 1, state: 'open', failed: 1, total: 1, url: `https://x.test/${hostile}` }
  for (const extra of [{ project: hostile }, { label: hostile }, { main: hostile }, { full: hostile }, { agent: hostile }, { model: hostile }, { step: hostile }, { warnings: [warning] }, { pull }]) {
    assert.doesNotMatch(rowHtml(row('working', extra)), /<img/, Object.keys(extra)[0])
  }
})

test('filters count each group present, keep the group order and clear themselves', () => {
  const rows = [row('working'), row('needs-you'), row('working'), row('done')]
  const items = filterItems(rows, 'working')
  assert.deepEqual(items.map((item) => [item.id, text(item.html)]), [['needs-you', '1 cần bạn'], ['working', '2 chạy'], ['done', '1 xong']])
  assert.deepEqual(items.map((item) => item.html.includes('aria-pressed="true"')), [false, true, false])
  assert.equal(visibleRows(rows, 'working').length, 2)
  assert.equal(visibleRows(rows, null).length, 4)
  assert.equal(activeFilter(rows, 'working'), 'working')
  assert.equal(activeFilter(rows, 'failed'), null)
})

test('a session at work on its failing pull request does not read as finished', () => {
  assert.equal(time('failed', { isRunning: true }), '3 phút')
  assert.equal(facts('failed', { isRunning: true }), 'lỗi · đang làm')
})

test('a session with an open question does not read as at work', () => {
  assert.equal(facts('needs-you', { isRunning: true }), 'cần bạn')
})
