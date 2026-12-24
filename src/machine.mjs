import { isFresh } from './host-snapshot.mjs'

const GB = 1024 ** 3

const isDrive = ({ path, free_gb: freeGb }) => typeof path === 'string' && Number.isFinite(freeGb)

// → { memory, disk }; disk is null while `ak host watch` gives no fresh reading. The snapshot belongs to another
// program, so a changed field costs only the part that it feeds.
export function machineView({ totalBytes, freeBytes, snapshot, now }) {
  const memory = { usedPercent: Math.round((1 - freeBytes / totalBytes) * 100), freeGb: freeBytes / GB }
  if (!isFresh(snapshot, now) || !Number.isFinite(snapshot.disk?.active_pct)) return { memory, disk: null }
  const drives = (snapshot.space ?? []).filter(isDrive).map(({ path, free_gb: freeGb, low }) => ({ name: path.replace(/[\\/]+$/, ''), freeGb, low: low === true }))
  return { memory, disk: { activePercent: Math.round(snapshot.disk.active_pct), drives } }
}
