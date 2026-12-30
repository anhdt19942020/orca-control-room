// Reads the process table on macOS, in the shape that host-probe.ps1 answers on Windows.
import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { gatedWords, isGate } from './host-queue.mjs'

const run = promisify(execFile)
// Without UTF-8, ps and lsof escape every accented letter; the C time format keeps the start time readable by Date.parse.
const OPTIONS = {
  env: { LC_CTYPE: 'en_US.UTF-8', LC_TIME: 'C', ...(process.env.TZ && { TZ: process.env.TZ }) },
  timeout: 20000,
  maxBuffer: 64 * 1024 * 1024
}

// A waiting gate measures the machine with these. They are not the command that it was asked to run.
const MEASURING_TOOLS = ['/usr/sbin/iostat', '/usr/sbin/ioreg', '/usr/bin/vm_stat', '/bin/ps']

const ROW = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s+(.*?)\s*$/

function rowFrom(line) {
  const [, pid, parent, startedAt, command] = line.match(ROW) ?? []
  if (!command) return null
  return { pid: Number(pid), parent: Number(parent), name: path.basename(command.split(' ')[0]), command, folder: null, startedAt: Date.parse(startedAt) }
}

function belongsToTheGateItself(row, gate) {
  // Between fork and exec a child still shows the command line of its gate; a child that has ended shows its name in brackets.
  if (row.command === gate.command || /^(\(.*\)|<defunct>)$/.test(row.command)) return true
  const tool = MEASURING_TOOLS.find((file) => row.command.split(' ')[0] === file)
  return tool !== undefined && path.basename(gatedWords(gate.command)[0] ?? '') !== path.basename(tool)
}

// `ps` text → rows, without what a gate starts for its own use.
export function rowsFrom(text) {
  const rows = text.split('\n').map(rowFrom).filter(Boolean)
  const gates = new Map(rows.filter(isGate).map((gate) => [gate.pid, gate]))
  return rows.filter((row) => !gates.has(row.parent) || !belongsToTheGateItself(row, gates.get(row.parent)))
}

// `lsof -Fpn` text → Map(pid → current folder)
export function foldersFrom(text) {
  const folders = new Map()
  let pid = null
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1))
    if (line.startsWith('n')) folders.set(pid, line.slice(1))
  }
  return folders
}

async function foldersOf(pids) {
  if (pids.length === 0) return new Map()
  // lsof exits with 1 when one of the processes has just ended; what it printed about the others is still good.
  const { stdout } = await run('/usr/sbin/lsof', ['-a', '-p', pids.join(','), '-d', 'cwd', '-Fpn'], OPTIONS).catch((error) => error)
  return foldersFrom(stdout ?? '')
}

// → { processes, threads, rows }
export async function readMacProcesses() {
  const [table, threads] = await Promise.all([
    run('/bin/ps', ['-axww', '-o', 'pid=,ppid=,lstart=,command='], OPTIONS),
    run('/bin/ps', ['-axM', '-o', 'pid='], OPTIONS)
  ])
  const lines = (text) => text.split('\n').filter((line) => line.trim() !== '').length
  const rows = rowsFrom(table.stdout)
  const folders = await foldersOf(rows.filter(isGate).map((gate) => gate.pid))
  return {
    processes: lines(table.stdout),
    threads: lines(threads.stdout),
    rows: rows.map((row) => (folders.has(row.pid) ? { ...row, folder: folders.get(row.pid) } : row))
  }
}
