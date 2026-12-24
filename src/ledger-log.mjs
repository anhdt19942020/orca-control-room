import { open, readdir } from 'node:fs/promises'
import path from 'node:path'

const HEAD_BYTES = 512
const TAIL_BYTES = 65536
const CLOCK_SLACK_MS = 2000

async function slice(file, rangeOf) {
  const handle = await open(file, 'r')
  try {
    const { size } = await handle.stat()
    const { from, length } = rangeOf(size)
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, from)
    return buffer.toString('utf8', 0, bytesRead)
  } finally {
    await handle.close()
  }
}

const headOf = (file) => slice(file, (size) => ({ from: 0, length: Math.min(size, HEAD_BYTES) }))

export const tailOf = (file) => slice(file, (size) => ({ from: Math.max(0, size - TAIL_BYTES), length: Math.min(size, TAIL_BYTES) }))

// Finds the log that one ledger-test-run process is writing. Logs are named `<sha>-<start time>.log`, and the first
// line holds the process id. That id decides, never the nearest time: another repo's run can start in the same second.
// → the file path, or null.
export async function logOf(run, logsDir) {
  const names = await readdir(logsDir).catch(() => [])
  const candidates = names
    .map((name) => /^[0-9a-f]{40}-(\d+)\.log$/.exec(name))
    .filter((match) => match && Number(match[1]) >= run.startedAt - CLOCK_SLACK_MS)
    .map(([name]) => path.join(logsDir, name))
  for (const file of candidates) {
    const start = await headOf(file).catch(() => '')
    if (start.includes(`task=ledger-test:${run.pid}:`)) return file
  }
  return null
}
