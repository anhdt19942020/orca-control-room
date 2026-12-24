// Signs that a session needs a look. They only inform: nothing here acts on a session.
import { RISKS } from './thresholds.mjs'

const SHOWN_OVERLAPS = 3

const holdIsLost = (leaseUntil, now) => now - leaseUntil > RISKS.lostConnectionMs

export function isDisconnected({ agent, activity, now }) {
  return agent.state === 'working' && activity?.leaseUntil != null && holdIsLost(activity.leaseUntil, now)
}

// Silence alone proves nothing: every known reason for being silent rules the warning out.
export function stuckWarning({ agent, activity, now }) {
  if (agent.state !== 'working' || agent.workingMode === 'monitoring') return null
  if (agent.children?.some((child) => child.state === 'working')) return null
  if (activity?.lastProgressAt == null || activity.leaseUntil == null || holdIsLost(activity.leaseUntil, now)) return null
  if (activity.running || activity.question) return null
  if (activity.thinkingSince != null && now - activity.thinkingSince < RISKS.thinkingMs) return null
  // A new prompt can reach Orca before the log has its line.
  const silentMs = now - Math.max(activity.lastProgressAt, agent.stateStartedAt ?? 0)
  if (silentMs < RISKS.noProgressMs) return null
  return { kind: 'stuck', text: `Có thể bị kẹt · không có tiến triển ${Math.floor(silentMs / 60000)} phút`, detail: '' }
}

export function repeatedErrorWarning(activity) {
  const repeated = activity?.repeatedError
  if (!repeated) return null
  return { kind: 'repeated-error', text: `Cùng lỗi ${repeated.count} lần liên tiếp`, detail: `${repeated.operation}: ${repeated.error}` }
}

const slashed = (file) => file.replaceAll('\\', '/').replace(/\/+$/, '')
const comparable = (file) => (process.platform === 'win32' ? slashed(file).toLowerCase() : slashed(file))

const intersect = (a, b) => a.some(([from, to]) => b.some(([start, end]) => from <= end && start <= to))

// The files a session wrote lately inside a worktree, by comparable path.
function recentWrites({ writes }, roots, now) {
  return new Map((writes ?? []).flatMap((write) => {
    const key = comparable(write.file)
    // The longest root, because a worktree can lie inside another one.
    const root = roots.filter((found) => key.startsWith(`${comparable(found)}/`)).sort((a, b) => b.length - a.length)[0]
    if (root === undefined || !(now - write.at <= RISKS.sameFileMs)) return []
    return [[key, { ...write, relative: slashed(write.file).slice(slashed(root).length + 1) }]]
  }))
}

function overlapWarning(mine, theirs, otherName) {
  const lines = intersect(mine.ranges, theirs.ranges) ? ' · trùng vùng dòng' : ''
  return {
    kind: 'overlap',
    text: `Sửa chồng file ${mine.relative.split('/').pop()}${lines}`,
    detail: `${mine.relative} · ${otherName}`
  }
}

// → Map(session id → warnings) for files that two running sessions wrote at about the same time.
export function overlapWarnings(sessions, now, roots) {
  const active = sessions.filter((session) => session.isActive).map((session) => ({ ...session, files: recentWrites(session, roots, now) }))
  return new Map(active.map((session) => {
    const found = active
      .filter((other) => other.id !== session.id)
      .flatMap((other) => [...session.files]
        .filter(([key]) => other.files.has(key))
        .map(([key, mine]) => ({ at: Math.max(mine.at, other.files.get(key).at), warning: overlapWarning(mine, other.files.get(key), other.name) })))
    return [session.id, found.sort((a, b) => b.at - a.at).slice(0, SHOWN_OVERLAPS).map(({ warning }) => warning)]
  }))
}
