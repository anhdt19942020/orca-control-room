import { execFileSync } from 'node:child_process'
import os from 'node:os'

// `vm_stat` text → bytes that programs can still get, or null when a needed line is missing.
export function macAvailableBytes(text, totalBytes) {
  const pageSize = Number(text.match(/page size of (\d+) bytes/)?.[1])
  const pages = (label) => Number(text.match(new RegExp(`^${label}:\\s+(\\d+)`, 'm'))?.[1])
  const held = ['Pages active', 'Pages inactive', 'Pages speculative', 'Pages wired down', 'Pages occupied by compressor']
  const givenBack = ['Pages purgeable', 'File-backed pages']
  const sum = (labels) => labels.reduce((total, label) => total + pages(label), 0)
  const available = totalBytes - (sum(held) - sum(givenBack)) * pageSize
  return Number.isFinite(available) ? available : null
}

// os.freemem() on macOS leaves out the file cache, so a healthy Mac reads as almost full.
// process.availableMemory() does not help: Orca runs plugins in Bun, where it leaves the cache out too.
export function availableBytes() {
  if (process.platform !== 'darwin') return os.freemem()
  try {
    const text = execFileSync('/usr/bin/vm_stat', { encoding: 'utf8', timeout: 1000 })
    return macAvailableBytes(text, os.totalmem()) ?? os.freemem()
  } catch {
    // The low reading only makes the advice more careful; the worker must keep running.
    return os.freemem()
  }
}
