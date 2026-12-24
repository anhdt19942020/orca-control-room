import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const FRESH_MS = 60000
const FILE = path.join(os.homedir(), '.agentkit', 'host', 'status.json')

// The last reading of `ak host watch`. A missing or half-written file only means that nothing is known now.
export const readHostSnapshot = () => readFile(FILE, 'utf8').then((content) => JSON.parse(content).data).catch(() => null)

export function isFresh(snapshot, now) {
  const sampledAt = Date.parse(snapshot?.sampled_at ?? '')
  return Number.isFinite(sampledAt) && now - sampledAt <= FRESH_MS
}
