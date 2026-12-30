import assert from 'node:assert/strict'
import os from 'node:os'
import { test } from 'node:test'
import { availableBytes, macAvailableBytes } from '../src/available-memory.mjs'

const GB = 1024 ** 3

// Captured on a 16 GB Mac while macOS reported normal memory pressure and no swap.
const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    22392.
Pages active:                                 357672.
Pages inactive:                               356669.
Pages speculative:                               396.
Pages throttled:                                   0.
Pages wired down:                             124728.
Pages purgeable:                                 130.
File-backed pages:                            250606.
Anonymous pages:                              464131.
Pages stored in compressor:                   345964.
Pages occupied by compressor:                 154702.
`

test('on macOS the file cache counts as available memory', () => {
  const usedPercent = (1 - macAvailableBytes(VM_STAT, 16 * GB) / (16 * GB)) * 100
  assert.equal(Math.round(usedPercent), 71)
})

test('a vm_stat text without a needed line gives no reading', () => {
  assert.equal(macAvailableBytes(VM_STAT.replace(/^File-backed.*\n/m, ''), 16 * GB), null)
  assert.equal(macAvailableBytes('', 16 * GB), null)
})

test('this Mac has more available memory than os.freemem() says', { skip: process.platform !== 'darwin' }, () => {
  const bytes = availableBytes()
  assert.ok(bytes > os.freemem() * 1.2 && bytes < os.totalmem(), `${bytes}`)
})
