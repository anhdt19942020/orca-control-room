import assert from 'node:assert/strict'
import { test } from 'node:test'
import { curveBetween, smoothAt } from '../panel/cpu-chart.js'

// Uneven times, as a busy machine gives them.
const SAMPLES = [
  { at: 0, value: 20 }, { at: 1000, value: 90 }, { at: 2300, value: 40 }, { at: 3000, value: 60 }, { at: 4100, value: 10 }, { at: 5000, value: 100 }
]

test('the curve has no jumps, also between unevenly timed samples', () => {
  const line = curveBetween(SAMPLES, 0, 5000)
  assert.equal(line.length, 51)
  const steps = line.slice(1).map(({ value }, i) => Math.abs(value - line[i].value))
  assert.ok(Math.max(...steps) < 15, `largest step ${Math.max(...steps)}`)
  assert.ok(line.every(({ value }) => value >= 10 && value <= 100))
})

test('a new sample does not move what the slide has already shown', () => {
  const earlier = SAMPLES.slice(0, -1)
  const settledUntil = (3000 + 4100) / 2
  for (let t = 0; t <= settledUntil; t += 50) assert.equal(smoothAt(earlier, t), smoothAt(SAMPLES, t), `at ${t}`)
  assert.notEqual(smoothAt(earlier, 4000), smoothAt(SAMPLES, 4000))
})

test('evenly timed samples of one value stay flat', () => {
  const flat = [0, 1000, 2000, 3000].map((at) => ({ at, value: 50 }))
  assert.ok(curveBetween(flat, 0, 3000).every(({ value }) => Math.abs(value - 50) < 1e-9))
})

test('outside the samples there is no line', () => {
  assert.equal(smoothAt(SAMPLES, -1), null)
  assert.equal(smoothAt(SAMPLES, 5001), null)
  assert.deepEqual(curveBetween([SAMPLES[0]], 0, 5000), [])
  assert.deepEqual(curveBetween([], 0, 5000), [])
})
