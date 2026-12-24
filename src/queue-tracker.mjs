import { estimatedPercent, historyKey, jobsFrom, loggedPercent, MIN_RECORDED_MS, waitReason, withDuration } from './host-queue.mjs'
import { logOf, tailOf } from './ledger-log.mjs'

// After a longer gap between readings (failures, sleep) the moment a job ended is not known well enough to learn from.
const MAX_LEARNING_GAP_MS = 10000

// Follows the queue from one reading to the next: finds real progress, and learns how long each command takes.
export function createQueueTracker({ readProcesses, readSnapshot, placeOf, logsDir, loadDurations, saveDurations, report, now = Date.now }) {
  let state = { jobs: [], counts: null, snapshot: null, error: null, readAt: null }
  // null until loaded: saving before that would overwrite what earlier sessions learned.
  let durations = null
  let storageFailed = false
  // Looked up once per job and kept while it lives.
  const placeById = new Map()
  const logByRun = new Map()

  // Run times are an extra: a storage failure is reported once and never stops the list.
  async function withStorage(action) {
    try {
      await action()
      storageFailed = false
    } catch (error) {
      if (!storageFailed) report(`run times are not available: ${error.message}`)
      storageFailed = true
    }
  }

  async function placeOfJob(job) {
    if (!placeById.has(job.id) && job.folder) placeById.set(job.id, await placeOf(job.folder))
    return placeById.get(job.id) ?? null
  }

  async function realPercent({ ledgerRun }) {
    if (!ledgerRun) return null
    if (!logByRun.has(ledgerRun.pid)) {
      const found = await logOf(ledgerRun, logsDir)
      if (!found) return null
      logByRun.set(ledgerRun.pid, found)
    }
    return loggedPercent(await tailOf(logByRun.get(ledgerRun.pid)).catch(() => ''))
  }

  async function described(job) {
    const earlier = state.jobs.find((known) => known.id === job.id)
    // The command has ended and its gate is about to: still the same run, not a new wait.
    if (earlier?.state === 'running' && job.state === 'waiting') return earlier
    const place = await placeOfJob(job)
    return {
      id: job.id,
      label: job.label,
      state: job.state,
      since: job.since,
      runPid: job.ledgerRun?.pid ?? null,
      project: place?.project ?? 'không rõ dự án',
      branch: place?.branch ?? null,
      history: place ? historyKey(place.project, job.label) : null,
      percent: await realPercent(job)
    }
  }

  function forget(ended, jobs) {
    ended.forEach((job) => placeById.delete(job.id))
    const livePids = new Set(jobs.map((job) => job.runPid))
    ;[...logByRun.keys()].filter((pid) => !livePids.has(pid)).forEach((pid) => logByRun.delete(pid))
  }

  // A job that is gone from the table has ended; it ran until about now.
  async function learnFrom(ended, endedAt) {
    const lasting = ended.filter((job) => job.state === 'running' && job.history && endedAt - job.since >= MIN_RECORDED_MS)
    if (lasting.length === 0 || durations === null) return
    durations = lasting.reduce((history, job) => withDuration(history, job.history, endedAt - job.since), durations)
    await withStorage(() => saveDurations(durations))
  }

  // Never rejects: a failed reading keeps the last list and is shown in the panel.
  async function refresh() {
    if (durations === null) await withStorage(async () => { durations = (await loadDurations()) ?? {} })
    try {
      const [reading, snapshot] = await Promise.all([readProcesses(), readSnapshot()])
      const readAt = now()
      const jobs = await Promise.all(jobsFrom(reading.rows).map(described))
      const present = new Set(jobs.map((job) => job.id))
      const ended = state.jobs.filter((job) => !present.has(job.id))
      const gap = readAt - state.readAt
      state = { jobs, counts: { processes: reading.processes, threads: reading.threads }, snapshot, error: null, readAt }
      forget(ended, jobs)
      if (gap <= MAX_LEARNING_GAP_MS) await learnFrom(ended, readAt)
    } catch (error) {
      state = { ...state, error: error.message }
    }
  }

  function rowOf(job, at) {
    const elapsedMs = Math.max(0, at - job.since)
    const row = { id: job.id, project: job.project, branch: job.branch, label: job.label, state: job.state, elapsedMs }
    if (job.state === 'waiting') return { ...row, reason: waitReason(state.snapshot, at) }
    if (job.percent !== null) return { ...row, percent: job.percent, estimated: false }
    const estimate = estimatedPercent(durations?.[job.history], elapsedMs)
    return estimate === null ? row : { ...row, percent: estimate, estimated: true }
  }

  const view = (at) => ({ ready: state.readAt !== null, error: state.error, counts: state.counts, jobs: state.jobs.map((job) => rowOf(job, at)) })

  return { refresh, view }
}
