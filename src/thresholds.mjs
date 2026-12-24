// Every limit that decides a label, a colour or a warning. They are first guesses: change them here only.

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

// Advice about starting more agents. A label changes only after a whole window on the other side of its limit.
export const LOAD = {
  windowMs: MINUTE,
  // Fewer samples than this share of the window say nothing about it.
  neededShare: 0.75,
  cpuHighPercent: 85,
  cpuCalmPercent: 75,
  memoryLowPercent: 15,
  memoryCalmPercent: 20
}

export const SESSIONS = {
  shownDoneMs: HOUR,
  // A result that nobody looked at, or a failure, stays longer than one that was seen.
  shownUnreadMs: 24 * HOUR,
  // Orca gives no time for a merged pull request, so the last activity of its workspace stands in for it.
  shownMergedPullMs: 48 * HOUR
}

export const RISKS = {
  noProgressMs: 5 * MINUTE,
  // An open request to the model counts as thinking for this long; afterwards the connection is more likely gone.
  thinkingMs: 15 * MINUTE,
  repeatedErrors: 3,
  // So many other steps that went well mean that the session moved on from a repeated error.
  movedOnAfterSteps: 5,
  // Two sessions write the same file at the same time when both wrote it within this time.
  sameFileMs: 30 * MINUTE,
  // Orca renews the hold on a running session every half minute.
  lostConnectionMs: 90 * SECOND
}

// Share of the usable context, in percent, from which each level starts.
export const CONTEXT_LEVELS = [
  { level: 'critical', from: 90 },
  { level: 'high', from: 80 },
  { level: 'raised', from: 60 },
  { level: 'calm', from: 0 }
]

export const PERFORMANCE = { windowMs: 24 * HOUR }
