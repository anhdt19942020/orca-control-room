import { LOAD } from './thresholds.mjs'

const SAMPLE_MS = 1000
const needed = LOAD.windowMs * LOAD.neededShare
// A longer hole between two samples ends every run of samples on one side of a limit.
const longestHoleMs = LOAD.windowMs - needed

const CALM = { cpuHigh: false, memoryLow: false, cpuCalmSince: null, memoryLowSince: null, memoryCalmSince: null }
const UNKNOWN = { level: 'unknown', reasons: [], cpuMean: null }

const since = (before, holds, at) => (holds ? Math.min(before ?? at, at) : null)
const lasted = (start, at) => start !== null && at - start >= LOAD.windowMs

function next(state, { at, memoryFreePercent }, cpuMean, enough) {
  const cpuCalmSince = since(state.cpuCalmSince, enough && cpuMean < LOAD.cpuCalmPercent, at)
  const memoryLowSince = since(state.memoryLowSince, memoryFreePercent < LOAD.memoryLowPercent, at)
  const memoryCalmSince = since(state.memoryCalmSince, memoryFreePercent > LOAD.memoryCalmPercent, at)
  return {
    cpuHigh: (enough && cpuMean >= LOAD.cpuHighPercent) || (state.cpuHigh && !lasted(cpuCalmSince, at)),
    memoryLow: lasted(memoryLowSince, at) || (state.memoryLow && !lasted(memoryCalmSince, at)),
    cpuCalmSince,
    memoryLowSince,
    memoryCalmSince
  }
}

function viewOf({ cpuHigh, memoryLow }, cpuMean) {
  const reasons = [cpuHigh && 'CPU cao kéo dài', memoryLow && 'RAM khả dụng thấp'].filter(Boolean)
  return { level: reasons.length > 0 ? 'hold' : 'ok', reasons, cpuMean }
}

// Advice about starting more agents, from one reading of the machine a second.
export function createLoadAdvice() {
  let samples = []
  let state = CALM
  let view = UNKNOWN

  function add({ at, cpuPercent, memoryFreePercent }) {
    if (![at, cpuPercent, memoryFreePercent].every(Number.isFinite)) return
    // Samples from the future are left over from before the clock was set back.
    const kept = samples.filter((sample) => sample.at < at && at - sample.at < LOAD.windowMs)
    const last = kept.at(-1)
    if (!last) state = CALM
    else if (at - last.at > longestHoleMs) state = { ...state, cpuCalmSince: null, memoryLowSince: null, memoryCalmSince: null }
    samples = [...kept, { at, cpuPercent, memoryFreePercent }]

    const enough = samples.length >= needed / SAMPLE_MS && at - samples[0].at >= needed
    const cpuMean = samples.reduce((sum, sample) => sum + sample.cpuPercent, 0) / samples.length
    state = next(state, { at, memoryFreePercent }, cpuMean, enough)
    view = enough ? viewOf(state, cpuMean) : UNKNOWN
  }

  return { add, view: () => view }
}
