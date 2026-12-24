import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLoadAdvice } from '../src/load-advice.mjs'

const HIGH = 'CPU cao kéo dài'
const LOW = 'RAM khả dụng thấp'

function machine() {
  const advice = createLoadAdvice()
  let at = 1000000
  return {
    // One sample a second.
    run(seconds, cpuPercent, memoryFreePercent = 50) {
      for (let i = 0; i < seconds; i += 1) advice.add({ at: (at += 1000), cpuPercent, memoryFreePercent })
      return advice.view()
    },
    jump(ms) {
      at += ms
    }
  }
}

test('too few samples say nothing', () => {
  assert.deepEqual(createLoadAdvice().view(), { level: 'unknown', reasons: [], cpuMean: null })
  const pc = machine()
  assert.deepEqual(pc.run(45, 100, 1), { level: 'unknown', reasons: [], cpuMean: null })
  assert.equal(pc.run(1, 100, 1).level, 'hold')
})

test('one spike does not change the label', () => {
  const pc = machine()
  pc.run(90, 30)
  assert.equal(pc.run(1, 100, 1).level, 'ok')
  assert.equal(pc.run(60, 30).level, 'ok')
})

test('sustained load holds, and recovery needs a whole calm window', () => {
  const pc = machine()
  assert.deepEqual(pc.run(60, 90), { level: 'hold', reasons: [HIGH], cpuMean: 90 })
  // The mean falls below the calm limit after 17 samples of 30.
  assert.equal(pc.run(75, 30).level, 'hold')
  assert.deepEqual(pc.run(5, 30).reasons, [])
})

test('flapping around the limits keeps the label', () => {
  const pc = machine()
  pc.run(60, 90)
  for (let i = 0; i < 20; i += 1) {
    assert.equal(pc.run(5, 70).level, 'hold')
    assert.equal(pc.run(5, 90).level, 'hold')
  }
  const quiet = machine()
  quiet.run(60, 30)
  for (let i = 0; i < 20; i += 1) {
    assert.equal(quiet.run(5, 90, 10).level, 'ok')
    assert.equal(quiet.run(5, 70, 30).level, 'ok')
  }
})

test('memory turns low and calm only after a whole window of every sample', () => {
  const pc = machine()
  assert.equal(pc.run(60, 10, 10).level, 'ok')
  assert.deepEqual(pc.run(1, 10, 10).reasons, [LOW])
  assert.equal(pc.run(60, 10, 25).level, 'hold')
  assert.equal(pc.run(1, 10, 18).level, 'hold')
  assert.equal(pc.run(60, 10, 25).level, 'hold')
  assert.equal(pc.run(1, 10, 25).level, 'ok')
})

test('both reasons are listed', () => {
  assert.deepEqual(machine().run(70, 95, 5).reasons, [HIGH, LOW])
})

test('after sleep the old samples are gone', () => {
  const pc = machine()
  pc.run(70, 95, 5)
  pc.jump(3600000)
  assert.equal(pc.run(1, 10).level, 'unknown')
  assert.equal(pc.run(60, 10).level, 'ok')
})

test('a clock set back drops the samples from the future', () => {
  const pc = machine()
  pc.run(70, 95)
  pc.jump(-3600000)
  assert.equal(pc.run(1, 10).level, 'unknown')
  assert.deepEqual(pc.run(60, 10), { level: 'ok', reasons: [], cpuMean: 10 })
})
