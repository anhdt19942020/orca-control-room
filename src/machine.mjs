import { isFresh } from './host-snapshot.mjs'

const GB = 1024 ** 3

// → { memory, disk }; disk is null while `ak host watch` gives no fresh reading.
export function machineView({ totalBytes, freeBytes, snapshot, now }) {
  const memory = { usedPercent: Math.round((1 - freeBytes / totalBytes) * 100), freeGb: freeBytes / GB }
  if (!isFresh(snapshot, now)) return { memory, disk: null }
  const { activePercent, latencyMs, drives } = snapshot
  // macOS does not tell how busy a disk is; the free space is still known there.
  if (activePercent === null && drives.length === 0) return { memory, disk: null }
  return { memory, disk: { activePercent: activePercent === null ? null : Math.round(activePercent), latencyMs, drives } }
}
