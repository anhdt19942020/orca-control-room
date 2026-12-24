import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const FRESH_MS = 60000
const FILE = path.join(os.homedir(), '.agentkit', 'host', 'status.json')

const listOf = (value, isKnown) => (Array.isArray(value) ? value.filter(isKnown) : [])
const isDrive = (drive) => typeof drive?.path === 'string' && Number.isFinite(drive.free_gb)

// The snapshot belongs to another program. What this code does not recognise is left out here, so the sections can
// rely on the rest. → { sampled_at, verdict, reasons, activePercent, drives } or null
export function knownParts(data) {
  if (typeof data !== 'object' || data === null) return null
  return {
    sampled_at: data.sampled_at,
    verdict: data.verdict,
    reasons: listOf(data.reasons, (reason) => typeof reason === 'string'),
    activePercent: Number.isFinite(data.disk?.active_pct) ? data.disk.active_pct : null,
    drives: listOf(data.space, isDrive).map(({ path: root, free_gb: freeGb, low }) => ({ name: root.replace(/[\\/]+$/, ''), freeGb, low: low === true }))
  }
}

// The last reading of `ak host watch`. A missing or half-written file only means that nothing is known now.
export const readHostSnapshot = () => readFile(FILE, 'utf8').then((content) => knownParts(JSON.parse(content).data)).catch(() => null)

export function isFresh(snapshot, now) {
  const sampledAt = Date.parse(snapshot?.sampled_at ?? '')
  return Number.isFinite(sampledAt) && now - sampledAt <= FRESH_MS
}
