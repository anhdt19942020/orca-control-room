import { isFresh } from './host-snapshot.mjs'

const GB = 1024 ** 3

// → { memory, disk }; disk is null while `ak host watch` gives no fresh reading.
export function machineView({ totalBytes, freeBytes, snapshot, now }) {
  const memory = { usedPercent: Math.round((1 - freeBytes / totalBytes) * 100), freeGb: freeBytes / GB }
  if (!isFresh(snapshot, now) || snapshot.activePercent === null) return { memory, disk: null }
  return { memory, disk: { activePercent: Math.round(snapshot.activePercent), drives: snapshot.drives } }
}
