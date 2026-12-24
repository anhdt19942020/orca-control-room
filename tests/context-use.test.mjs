import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contextSettings, contextUse, contextWindow } from '../src/context-use.mjs'

const settings = { autoCompactPercent: null, autoCompact: false, longContext: true }
const use = (percent, extra) => contextUse({ tokens: percent * 2000, model: 'claude-haiku-4-5', compactions: 0, settings, ...extra })

test('the level changes exactly at its limit and goes back down after a compaction', () => {
  const levels = [59, 60, 80, 90, 25].map((percent) => [use(percent).percent, use(percent).level])
  assert.deepEqual(levels, [[59, 'calm'], [60, 'raised'], [80, 'high'], [90, 'critical'], [25, 'calm']])
  assert.equal(use(59.6).level, 'raised')
})

test('an unknown model or unknown tokens give no figure instead of zero', () => {
  assert.equal(use(10, { model: 'gpt-6' }), null)
  assert.equal(use(10, { model: null }), null)
  assert.equal(use(10, { tokens: null }), null)
})

test('the limit is where compaction starts', () => {
  const view = contextUse({ tokens: 294000, model: 'claude-opus-5-6', compactions: 2, settings: { ...settings, autoCompact: true, autoCompactPercent: 60 } })
  assert.deepEqual(view, { percent: 50, level: 'calm', tokens: 294000, limit: 588000, window: 1000000, compactions: 2 })
})

test('the window depends on the model and on whether long context is allowed', () => {
  const large = ['claude-fable-5', 'claude-mythos-5', 'claude-haiku-5-5', 'claude-opus-4-6', 'claude-opus-4-8', 'claude-sonnet-4-6']
  const small = ['claude-opus-4-20250514', 'claude-opus-4-1', 'claude-opus-4-5', 'claude-sonnet-4', 'claude-sonnet-4-5-20250929', 'claude-haiku-4-5-20251001']
  for (const model of large) assert.equal(contextWindow(model, settings), 1000000, model)
  for (const model of small) assert.equal(contextWindow(model, settings), 200000, model)
  assert.equal(contextWindow('claude-opus-5-6', { ...settings, longContext: false }), 200000)
  assert.equal(contextWindow('claude-haiku-4-9', settings), null)
})

test('settings in a missing or odd shape fall back to the defaults', () => {
  const defaults = { autoCompactPercent: null, autoCompact: true, longContext: true }
  for (const odd of [undefined, null, 'text', {}, { env: null }, { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: 'x' } }]) {
    assert.deepEqual(contextSettings(odd), defaults)
  }
  const set = { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '60', CLAUDE_CODE_DISABLE_1M_CONTEXT: '1' }, autoCompactEnabled: false }
  assert.deepEqual(contextSettings(set), { autoCompactPercent: 60, autoCompact: false, longContext: false })
})
