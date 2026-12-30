import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

const READ_TIMEOUT_MS = 15000
const MAX_ANSWER_BYTES = 32 * 1024 * 1024

export function orcaProgram() {
  const beside = path.join(path.dirname(process.execPath), 'resources', 'bin', 'orca.exe')
  return existsSync(beside) ? beside : 'orca'
}

// → the workspaces that Orca lists, with their repo and folder
export async function readWorktrees(signal) {
  const { stdout } = await promisify(execFile)(orcaProgram(), ['worktree', 'ps', '--json'], {
    timeout: READ_TIMEOUT_MS,
    maxBuffer: MAX_ANSWER_BYTES,
    windowsHide: true,
    signal
  })
  return JSON.parse(stdout).result.worktrees
}
