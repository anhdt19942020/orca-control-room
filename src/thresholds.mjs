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

export const PERFORMANCE = { windowMs: 24 * HOUR }
