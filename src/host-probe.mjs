import { spawn } from 'node:child_process'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { readMacProcesses } from './mac-process-reader.mjs'

const SCRIPT = fileURLToPath(new URL('./host-probe.ps1', import.meta.url))
// A saturated machine can take several seconds; past this the process is stuck and is replaced.
const ANSWER_TIMEOUT_MS = 30000

const powershell = () => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

const startPowershell = () =>
  spawn(powershell(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true
  })

// One PowerShell process answers every reading; starting one per reading costs about a second of CPU each time.
export function createProbe({ start = startPowershell, timeoutMs = ANSWER_TIMEOUT_MS } = {}) {
  let child = null
  let waiting = null
  let closed = false

  function settle(error, answer) {
    if (!waiting) return
    const { resolve, reject, timer } = waiting
    waiting = null
    clearTimeout(timer)
    if (error) reject(error)
    else resolve(answer)
  }

  function drop(reason) {
    const old = child
    child = null
    if (old) old.kill()
    settle(new Error(reason))
  }

  function open() {
    const opened = start()
    const lost = (reason) => {
      if (child === opened) drop(reason)
    }
    opened.on('error', (error) => lost(`the process reader did not start: ${error.message}`))
    opened.on('exit', (code) => lost(`the process reader ended (exit ${code})`))
    opened.stdin.on('error', () => lost('the process reader closed its input'))
    createInterface({ input: opened.stdout }).on('line', (line) => {
      if (child !== opened) return
      try {
        const answer = JSON.parse(line)
        settle(answer.error ? new Error(answer.error) : null, answer)
      } catch {
        settle(new Error('the process reader answered with text that is not JSON'))
      }
    })
    return opened
  }

  function read() {
    if (closed) return Promise.reject(new Error('the process reader was stopped'))
    if (waiting) return Promise.reject(new Error('a reading is already running'))
    child ??= open()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => drop('the process reader did not answer in time'), timeoutMs)
      waiting = { resolve, reject, timer }
      child.stdin.write('\n')
    })
  }

  // Final: a round that is still under way must not start a new process.
  function stop() {
    closed = true
    drop('the process reader was stopped')
  }

  return { read, stop }
}

// macOS answers with two short commands, so there no process has to stay open.
export const createProcessReader = () => (process.platform === 'darwin' ? { read: readMacProcesses, stop: () => {} } : createProbe())
