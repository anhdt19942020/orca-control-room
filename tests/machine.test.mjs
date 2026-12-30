import assert from 'node:assert/strict'
import { test } from 'node:test'
import { waitReason } from '../src/host-queue.mjs'
import { knownParts } from '../src/host-snapshot.mjs'
import { machineView } from '../src/machine.mjs'

const NOW = 1_800_000_000_000
const data = { sampled_at: new Date(NOW).toISOString(), disk: { active_pct: 61.4, latency_ms: 2 }, space: [{ path: 'C:\\', free_gb: 149.8, low: false }, { path: 'D:\\', free_gb: 12, low: true }], verdict: 'hold', reasons: ['cpu hold: busy 98%'] }
const snapshot = knownParts(data)

test('memory is always known; the disk only from a fresh snapshot', () => {
  const input = { totalBytes: 32 * 1024 ** 3, freeBytes: 8 * 1024 ** 3, snapshot, now: NOW }
  assert.deepEqual(machineView(input), {
    memory: { usedPercent: 75, freeGb: 8 },
    disk: { activePercent: 61, latencyMs: 2, drives: [{ name: 'C:', freeGb: 149.8, low: false }, { name: 'D:', freeGb: 12, low: true }] }
  })
  assert.equal(machineView({ ...input, now: NOW + 61000 }).disk, null)
  assert.equal(machineView({ ...input, snapshot: null }).disk, null)
})

// The disk and space parts are what `ak host watch` wrote on a Mac.
test('a Mac snapshot, which has no busy percentage, still gives latency and free space', () => {
  const known = knownParts({ ...data, disk: { device: 'disk0', active_pct: null, latency_ms: 0.1 }, space: [{ path: '/Users/an/.agentkit/host', free_gb: 158.7, low: false }, { path: '/Volumes/Data/x', free_gb: 9, low: true }] })
  assert.deepEqual(machineView({ totalBytes: 2, freeBytes: 1, snapshot: known, now: NOW }).disk, {
    activePercent: null, latencyMs: 0.1, drives: [{ name: 'ổ hệ thống', freeGb: 158.7, low: false }, { name: 'Data', freeGb: 9, low: true }]
  })
})

test('a snapshot in a changed shape costs only what is no longer known', () => {
  const view = (changes) => {
    const known = knownParts({ ...data, ...changes })
    return { disk: machineView({ totalBytes: 2, freeBytes: 1, snapshot: known, now: NOW }).disk, reason: waitReason(known, NOW) }
  }
  assert.equal(view({}).reason, 'CPU bận 98%')
  assert.equal(view({ disk: { active: 5 } }).disk.activePercent, null)
  assert.equal(view({ disk: null }).disk.drives.length, 2)
  assert.equal(view({ disk: null, space: null }).disk, null)
  assert.deepEqual(view({ space: {} }).disk.drives, [])
  assert.deepEqual(view({ space: [null, { drive: 'C:' }, data.space[1]] }).disk.drives.map(({ name }) => name), ['D:'])
  assert.equal(view({ reasons: 'cpu hold' }).reason, 'máy đang quá tải')
  assert.equal(view({ reasons: [null, 5] }).reason, 'máy đang quá tải')
  assert.equal(knownParts('text'), null)
  assert.equal(knownParts(undefined), null)
})
