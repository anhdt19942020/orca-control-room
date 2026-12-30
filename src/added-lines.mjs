import { createReadStream } from 'node:fs'

const CHUNK_BYTES = 1024 * 1024
const NEWLINE = 10

// Reads log files that only grow. → read(file, size, onLine), which gives the lines added since the last call.
// A file that shrank was written anew, so it is read from the start again.
export function createAddedLines() {
  const readUpTo = new Map()
  return async function read(file, size, onLine) {
    const known = readUpTo.get(file) ?? 0
    const start = known > size ? 0 : known
    readUpTo.set(file, start)
    if (start === size) return
    let rest = Buffer.alloc(0)
    for await (const chunk of createReadStream(file, { start, end: size - 1, highWaterMark: CHUNK_BYTES })) {
      const bytes = rest.length > 0 ? Buffer.concat([rest, chunk]) : chunk
      const end = bytes.lastIndexOf(NEWLINE) + 1
      bytes.toString('utf8', 0, end).split('\n').forEach((line) => line && onLine(line))
      rest = bytes.subarray(end)
    }
    // An unfinished last line is read again next time.
    readUpTo.set(file, size - rest.length)
  }
}
