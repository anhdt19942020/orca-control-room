import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { isDisconnected, overlapWarnings, repeatedErrorWarning, stuckWarning } from './risks.mjs'
import { SESSIONS } from './thresholds.mjs'

const READ_TIMEOUT_MS = 15000
const SHOWN_TEXT_LENGTH = 300
const MAX_ANSWER_BYTES = 32 * 1024 * 1024

// What needs a person comes first.
const ORDER = ['needs-you', 'failed', 'warning', 'review', 'working', 'interrupted', 'disconnected', 'done']

// Orca's own word for an agent that waits for a person depends on the agent.
const NEEDS_YOU = new Set(['blocked', 'waiting'])
const CUT_SHORT = new Set(['cancellation', 'interruption', 'superseded'])

export function orcaProgram() {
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

// The known openings of prompts that Orca or a bot wrote. They say little; the session title names the task.
const isWrittenByMachine = (prompt) => /^(?:<|─|You are working inside Orca)/.test(prompt)

function taskOf(agent) {
  const prompt = (agent.prompt ?? '').trim()
  if (prompt && !isWrittenByMachine(prompt)) return prompt
  return agent.taskTitle ?? agent.activity?.title ?? prompt
}

const cut = (text) => (text ?? '').slice(0, SHOWN_TEXT_LENGTH)
// Answers are Markdown, but a row shows plain text.
const plain = (text) => (text ?? '').replace(/\*\*|`/g, '').replace(/^\s*(?:#{1,6}|[-*>])\s+/gm, '')
const sentences = (text) => plain(text).split(/(?<=[.!?…])\s+|\n+/).map((part) => part.trim()).filter(Boolean)
const since = (at, now) => (Number.isFinite(at) ? Math.max(0, now - at) : null)
const longForm = (parts) => cut([...new Set(parts.filter(Boolean))].join('\n'))

// → the group of an agent without its warnings and pull request, or null when it is no longer shown.
function stateOf(agent, activity, now) {
  if (NEEDS_YOU.has(agent.state) || (agent.state === 'working' && activity?.question)) return 'needs-you'
  if (agent.state === 'working') return isDisconnected({ agent, activity, now }) ? 'disconnected' : 'working'
  if (agent.state !== 'done') return null
  const age = now - agent.stateStartedAt
  const outcome = agent.mainAgent?.outcome
  const [group, shownMs] =
    outcome === 'failure' ? ['failed', SESSIONS.shownUnreadMs]
      : agent.interrupted || CUT_SHORT.has(outcome) ? ['interrupted', SESSIONS.shownDoneMs]
        : agent.activity?.unread ? ['review', SESSIONS.shownUnreadMs]
          : ['done', SESSIONS.shownDoneMs]
  return age <= shownMs ? group : null
}

// Whether the panel has a row for this agent, as far as Orca alone can tell.
export const isShown = (agent, now) => agent.activity?.listed !== false && stateOf(agent, null, now) !== null

// The second line of a row and what stands behind it in the tooltip.
function linesOf({ agent, activity, group }) {
  const task = taskOf(agent)
  const answer = agent.lastAssistantMessage
  if (group === 'needs-you') {
    const asked = activity?.question?.text || (activity?.awaiting ? `Cần cấp quyền: ${activity.awaiting}` : null)
    return { main: asked ?? sentences(answer).at(-1) ?? task, full: [asked ?? answer, task] }
  }
  if (agent.state === 'working') {
    const child = agent.workingMode === 'monitoring' ? agent.children?.find((one) => one.state === 'working') : null
    const doing = agent.workingMode === 'monitoring' ? child?.description : activity?.activity
    return { main: doing ?? task, full: [doing, task] }
  }
  if (group === 'failed') return { main: 'Phiên kết thúc với lỗi', full: ['Phiên kết thúc với lỗi', answer] }
  if (group === 'review') return { main: sentences(answer)[0] ?? task, full: [answer, task] }
  return { main: task, full: [task] }
}

function shownAgents(worktrees, activities, now) {
  return worktrees.flatMap((worktree) => (worktree.agents ?? [])
    .filter((agent) => agent.activity?.listed !== false)
    .flatMap((agent) => {
      const activity = activities?.get(agent.orcaSessionId) ?? null
      const group = stateOf(agent, activity, now)
      return group ? [{ worktree, agent, activity, group }] : []
    }))
}

// Two sessions of one workspace are told apart by their conversation.
function labelled(shown) {
  const nameOf = ({ worktree }) => `${worktree.repo}\n${worktree.displayName}`
  const counts = shown.reduce((found, entry) => found.set(nameOf(entry), (found.get(nameOf(entry)) ?? 0) + 1), new Map())
  return shown.map((entry) => {
    const { agent, worktree } = entry
    if (counts.get(nameOf(entry)) === 1) return { ...entry, label: worktree.displayName }
    const own = agent.conversationName || agent.displayName || String(agent.orcaSessionId ?? agent.paneKey).slice(-6)
    return { ...entry, label: `${worktree.displayName} · ${own}` }
  })
}

function agentRow({ worktree, agent, activity, group, label }, overlaps, now) {
  const isDone = agent.state === 'done'
  const isWorking = agent.state === 'working'
  const warnings = isDone ? [] : [stuckWarning({ agent, activity, now }), repeatedErrorWarning(activity), ...(overlaps.get(agent.paneKey) ?? [])].filter(Boolean)
  const lines = linesOf({ agent, activity, group })
  const warned = group === 'working' && warnings.length > 0
  const monitoring = isWorking && agent.workingMode === 'monitoring'
  return {
    id: agent.paneKey,
    isSession: true,
    isRunning: isWorking,
    group: warned ? 'warning' : group,
    project: worktree.repo,
    label,
    agent: agent.agentType,
    elapsedMs: since(group === 'needs-you' ? activity?.question?.askedAt ?? agent.stateStartedAt : agent.stateStartedAt, now),
    main: cut(warned ? warnings[0].text : lines.main),
    full: longForm(warned ? [warnings[0].text, ...warnings.map((warning) => warning.detail), ...lines.full] : lines.full),
    step: monitoring ? 'Chờ lệnh nền' : isWorking ? activity?.step ?? null : null,
    context: activity?.context ?? null,
    tests: activity?.tests ?? null,
    edits: activity?.edits ?? null,
    model: activity?.model ?? null,
    idleMs: since(activity?.lastProgressAt, now),
    warnings,
    pull: null,
    canOpen: Boolean(worktree.worktreeId)
  }
}

function hasFailingPull({ linkedPR, lastActivityAt }, now) {
  if (linkedPR?.checksStatus !== 'failure') return false
  return linkedPR.state === 'open' || (linkedPR.state === 'merged' && now - lastActivityAt <= SESSIONS.shownMergedPullMs)
}

const pullOf = ({ number, state, url, checksSummary }) => ({ number, state, failed: checksSummary?.failed ?? null, total: checksSummary?.total ?? null, url })

function pullLine({ number, state, failed, total }) {
  const checks = failed === null || total === null ? 'kiểm tra lỗi' : `${failed}/${total} kiểm tra lỗi`
  return `PR #${number} ${state === 'merged' ? 'đã merge' : 'đang mở'} · ${checks}`
}

const pullRowOnly = ({ repo, linkedPR, worktreeId }) => ({
  id: `pr:${linkedPR.url}`, isSession: false, isRunning: false, group: 'failed', project: repo, label: `PR #${linkedPR.number}`, agent: null,
  elapsedMs: null, main: pullLine(pullOf(linkedPR)), full: cut(linkedPR.title), step: null, context: null, tests: null, edits: null,
  model: null, idleMs: null, warnings: [], pull: pullOf(linkedPR), canOpen: Boolean(worktreeId)
})

// A session that waits for a person keeps its place; any other one with a failing pull request has failed.
function withFailedPull(row, { linkedPR }) {
  const pull = pullOf(linkedPR)
  if (row.group === 'needs-you') return { ...row, pull }
  const main = pullLine(pull)
  return { ...row, pull, group: 'failed', main, full: longForm([main, linkedPR.title, row.full]) }
}

// Adds each failing pull request to the newest session of its workspaces, or as a row of its own.
function withPulls(rows, worktrees, entries, now) {
  // Several workspaces can point at one pull request.
  const byUrl = Map.groupBy(worktrees.filter((worktree) => hasFailingPull(worktree, now)), (worktree) => worktree.linkedPR.url)
  const carriers = new Map()
  const alone = []
  for (const found of byUrl.values()) {
    const newest = entries
      .filter((entry) => found.includes(entry.worktree))
      .sort((a, b) => (b.agent.stateStartedAt ?? 0) - (a.agent.stateStartedAt ?? 0))[0]
    if (newest) carriers.set(newest.agent.paneKey, newest.worktree)
    else alone.push(pullRowOnly(found[0]))
  }
  return [...rows.map((row) => (carriers.has(row.id) ? withFailedPull(row, carriers.get(row.id)) : row)), ...alone]
}

// A result under review links to its pull request, so that its diff can be opened.
function reviewPull(row, { linkedPR }) {
  if (row.group !== 'review' || row.pull || linkedPR?.state !== 'open') return row
  return { ...row, pull: { ...pullOf(linkedPR), failed: linkedPR.checksSummary?.failed === 0 ? 0 : null } }
}

const byPriority = (a, b) => {
  const group = ORDER.indexOf(a.group) - ORDER.indexOf(b.group)
  if (group !== 0) return group
  const unknown = Number.MAX_SAFE_INTEGER
  const age = a.group === 'needs-you'
    ? (b.elapsedMs ?? -1) - (a.elapsedMs ?? -1)
    : (a.elapsedMs ?? unknown) - (b.elapsedMs ?? unknown)
  return age || String(a.id).localeCompare(String(b.id))
}

// `activities` is what the session logs say, by Orca session id; without it those fields are unknown.
export function sessionsFrom({ worktrees, activities, now }) {
  const entries = labelled(shownAgents(worktrees, activities, now))
  const overlaps = overlapWarnings(
    entries.map(({ agent, activity, label }) => ({ id: agent.paneKey, name: label, isActive: agent.state !== 'done', writes: activity?.writes })),
    now,
    worktrees.map((worktree) => worktree.path).filter(Boolean)
  )
  const rows = entries.map((entry) => reviewPull(agentRow(entry, overlaps, now), entry.worktree))
  return withPulls(rows, worktrees, entries, now).sort(byPriority)
}

// → where a row leads: { workspaceId, terminalId }, or null when there is nowhere to go.
export function openTarget(worktrees, rowId) {
  const targets = worktrees.filter((worktree) => worktree.worktreeId).flatMap((worktree) => [
    ...(worktree.agents ?? []).map((agent) => ({ id: agent.paneKey, worktree, address: agent.address })),
    ...(worktree.linkedPR ? [{ id: `pr:${worktree.linkedPR.url}`, worktree, address: null }] : [])
  ])
  const found = targets.find(({ id }) => id === rowId)
  if (!found) return null
  return { workspaceId: found.worktree.worktreeId, terminalId: found.address?.startsWith('term_') ? found.address : null }
}
