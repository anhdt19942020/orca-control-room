import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'

const JUST_FINISHED_MS = 60 * 60 * 1000
const READ_TIMEOUT_MS = 15000
const SHOWN_TASK_LENGTH = 300
const MAX_ANSWER_BYTES = 32 * 1024 * 1024

// What needs a person comes first.
const ORDER = ['needs-you', 'failed-checks', 'working', 'interrupted', 'finished']

// Orca's own word for an agent that waits for a person depends on the agent.
const NEEDS_YOU = new Set(['blocked', 'waiting'])

function orcaProgram() {
  const beside = path.join(path.dirname(process.execPath), 'resources', 'bin', 'orca.exe')
  return existsSync(beside) ? beside : 'orca'
}

// → the workspaces with their agents and pull request. The CLI is the only source that also has the PR checks.
export async function readWorktrees(signal) {
  const { stdout } = await promisify(execFile)(orcaProgram(), ['worktree', 'ps', '--json'], {
    timeout: READ_TIMEOUT_MS,
    maxBuffer: MAX_ANSWER_BYTES,
    windowsHide: true,
    signal
  })
  return JSON.parse(stdout).result.worktrees
}

function kindOf(agent, now) {
  if (NEEDS_YOU.has(agent.state)) return 'needs-you'
  if (agent.state === 'working') return 'working'
  if (!(now - agent.stateStartedAt <= JUST_FINISHED_MS)) return null
  return agent.interrupted ? 'interrupted' : 'finished'
}

// The known openings of prompts that Orca or a bot wrote. They say little; the session title names the task.
const isWrittenByMachine = (prompt) => /^(?:<|─|You are working inside Orca)/.test(prompt)

function taskOf(agent) {
  const prompt = (agent.prompt ?? '').trim()
  if (prompt && !isWrittenByMachine(prompt)) return prompt
  return agent.taskTitle ?? agent.activity?.title ?? prompt
}

const agentRows = (worktree, now) =>
  (worktree.agents ?? [])
    .map((agent) => ({ agent, kind: kindOf(agent, now) }))
    .filter(({ kind }) => kind !== null)
    .map(({ agent, kind }) => ({
      kind,
      project: worktree.repo,
      name: worktree.displayName,
      agent: agent.agentType,
      task: (taskOf(agent) ?? '').slice(0, SHOWN_TASK_LENGTH),
      elapsedMs: Number.isFinite(agent.stateStartedAt) ? Math.max(0, now - agent.stateStartedAt) : null
    }))

function failedPullRequests(worktrees) {
  const failed = worktrees.filter(({ linkedPR }) => linkedPR?.state === 'open' && linkedPR.checksStatus === 'failure')
  // Several workspaces can point at one pull request.
  const byUrl = new Map(failed.map((worktree) => [worktree.linkedPR.url, worktree]))
  return [...byUrl.values()].map(({ repo, linkedPR }) => ({
    kind: 'failed-checks',
    project: repo,
    name: `PR #${linkedPR.number}`,
    task: linkedPR.title,
    failed: linkedPR.checksSummary?.failed ?? null,
    total: linkedPR.checksSummary?.total ?? null
  }))
}

export function sessionsFrom(worktrees, now) {
  const rows = [...worktrees.flatMap((worktree) => agentRows(worktree, now)), ...failedPullRequests(worktrees)]
  return rows.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.elapsedMs ?? 0) - (b.elapsedMs ?? 0))
}
