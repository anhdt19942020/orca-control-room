import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextTab } from '../panel/tabs.js'

const ids = ['a', 'b', 'c']

test('arrows go round the tabs, Home and End go to the ends', () => {
  assert.equal(nextTab(ids, 'a', 'ArrowRight'), 'b')
  assert.equal(nextTab(ids, 'c', 'ArrowRight'), 'a')
  assert.equal(nextTab(ids, 'a', 'ArrowLeft'), 'c')
  assert.equal(nextTab(ids, 'c', 'ArrowLeft'), 'b')
  assert.equal(nextTab(ids, 'b', 'Home'), 'a')
  assert.equal(nextTab(ids, 'b', 'End'), 'c')
})

test('other keys move nothing', () => {
  for (const key of ['Enter', ' ', 'Tab', 'toString']) assert.equal(nextTab(ids, 'a', key), null, key)
})
