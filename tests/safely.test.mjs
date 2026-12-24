import assert from 'node:assert/strict'
import { test } from 'node:test'
import { safely } from '../src/safely.mjs'

test('a section that fails gives its error instead of taking the others down', () => {
  assert.deepEqual(safely(() => ({ ready: true }), {}), { ready: true })
  assert.deepEqual(safely(() => { throw new Error('hỏng') }, { rows: [] }), { ready: false, error: 'hỏng', rows: [] })
})
