import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { placeOf } from '../src/git-place.mjs'
import { createQueueTracker } from '../src/queue-tracker.mjs'

const T = 1_800_000_000_000
const SHA = 'a'.repeat(40)
const OTHER_SHA = 'b'.repeat(40)

async function temporaryFolder(t) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'control-room-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  return folder
}

const gateRow = { pid: 10, parent: 1, name: 'ak.exe', command: 'ak.exe host gate -- npm run build', startedAt: T, folder: 'D:/shop' }
const buildRow = { pid: 11, parent: 10, name: 'node.exe', command: 'node npm run build', startedAt: T, folder: null }

function trackerWith(overrides = {}) {
  const world = { now: T, rows: [], saved: undefined }
  const tracker = createQueueTracker({
    readProcesses: async () => ({ processes: 541, threads: 6634, rows: world.rows }),
    readSnapshot: async () => null,
    placeOf: async () => ({ project: 'shop', branch: 'main' }),
    logsDir: 'no-such-folder',
    loadDurations: async () => world.saved,
    saveDurations: async (durations) => { world.saved = durations },
    report: () => assert.fail('unexpected storage failure'),
    now: () => world.now,
    ...overrides
  })
  return { world, tracker }
}

test('the first run shows time only, the second an estimate from the first', async () => {
  const { world, tracker } = trackerWith()
  world.rows = [gateRow, buildRow]
  await tracker.refresh()
  assert.deepEqual(tracker.view(T + 1000).jobs, [
    { id: `10-${T}`, project: 'shop', branch: 'main', label: 'npm run build', state: 'running', elapsedMs: 1000 }
  ])

  world.now = T + 57000
  await tracker.refresh()
  world.now = T + 60000
  world.rows = []
  await tracker.refresh()
  assert.deepEqual(Object.values(world.saved), [[60000]])

  const later = T + 100000
  world.rows = [{ ...gateRow, pid: 20, startedAt: later }, { ...buildRow, pid: 21, parent: 20, startedAt: later }]
  await tracker.refresh()
  const [job] = tracker.view(later + 24000).jobs
  assert.equal(job.percent, 40)
  assert.equal(job.estimated, true)
})

test('a wait that ends without a run teaches nothing', async () => {
  const { world, tracker } = trackerWith()
  world.rows = [gateRow]
  await tracker.refresh()
  world.now = T + 5000
  world.rows = []
  await tracker.refresh()
  assert.equal(world.saved, undefined)
})

test('a failed reading keeps the list, reports the error, and the next one recovers', async () => {
  let fail = false
  const { tracker } = trackerWith({
    readProcesses: async () => {
      if (fail) throw new Error('reader ended')
      return { processes: 1, threads: 1, rows: [gateRow] }
    }
  })
  await tracker.refresh()
  fail = true
  await tracker.refresh()
  assert.equal(tracker.view(T).error, 'reader ended')
  assert.equal(tracker.view(T).jobs.length, 1)
  fail = false
  await tracker.refresh()
  assert.equal(tracker.view(T).error, null)
})

test('an end that no reading saw closely teaches nothing', async () => {
  const { world, tracker } = trackerWith()
  world.rows = [gateRow, buildRow]
  await tracker.refresh()
  world.now = T + 600000
  world.rows = []
  await tracker.refresh()
  assert.equal(world.saved, undefined)
})

test('a run stays a run while its gate is ending', async () => {
  const { world, tracker } = trackerWith()
  world.rows = [gateRow, buildRow]
  await tracker.refresh()
  world.rows = [gateRow]
  await tracker.refresh()
  assert.equal(tracker.view(T).jobs[0].state, 'running')
})

test('a gate in an unreadable folder neither learns nor borrows run times', async () => {
  const { world, tracker } = trackerWith()
  world.rows = [gateRow, buildRow]
  await tracker.refresh()
  world.now = T + 5000
  world.rows = [{ ...gateRow, pid: 20, folder: null }, { ...buildRow, pid: 21, parent: 20 }]
  await tracker.refresh()
  const learned = structuredClone(world.saved)
  assert.deepEqual(Object.values(learned), [[5000]])
  assert.equal(tracker.view(T + 1000).jobs[0].percent, undefined)
  assert.equal(tracker.view(T).jobs[0].project, 'không rõ dự án')
  world.now = T + 10000
  world.rows = []
  await tracker.refresh()
  assert.deepEqual(world.saved, learned)
})

test('broken storage is reported once, hides nothing and is never overwritten', async () => {
  const reports = []
  const saves = []
  const { world, tracker } = trackerWith({
    loadDurations: async () => { throw new Error('locked') },
    saveDurations: async (durations) => { saves.push(durations) },
    report: (message) => reports.push(message)
  })
  world.rows = [gateRow, buildRow]
  await tracker.refresh()
  assert.equal(tracker.view(T).jobs.length, 1)
  assert.equal(tracker.view(T).error, null)
  world.now = T + 5000
  world.rows = []
  await tracker.refresh()
  assert.deepEqual(saves, [])
  assert.deepEqual(reports, ['run times are not available: locked'])
})

const LEDGER_COMMAND = 'node C:/hooks/ledger-test-run.cjs --repo .'
const ledgerRows = (runPid) => [{ ...gateRow, command: `ak.exe host gate -- ${LEDGER_COMMAND}` }, { ...buildRow, pid: runPid, command: LEDGER_COMMAND }]
const writeLog = (folder, sha, startedAt, pid, progress) =>
  writeFile(path.join(folder, `${sha}-${startedAt}.log`), `ledger-test-run: binding tree=x command=y task=ledger-test:${pid}:2027\n[${progress}] ok   x (1s)\n`)

test('real progress comes from the log of this process, not from another run or an older one', async (t) => {
  const logsDir = await temporaryFolder(t)
  await writeLog(logsDir, OTHER_SHA, T + 10, 99, '9/10')
  await writeLog(logsDir, SHA, T - 900000, 11, '8/10')
  await writeLog(logsDir, SHA, T + 20, 11, '3/10')
  const { world, tracker } = trackerWith({ logsDir })
  world.rows = ledgerRows(11)
  await tracker.refresh()
  const [job] = tracker.view(T).jobs
  assert.equal(job.percent, 30)
  assert.equal(job.estimated, false)
})

test('a second test run under the same gate shows its own progress', async (t) => {
  const logsDir = await temporaryFolder(t)
  await writeLog(logsDir, SHA, T + 10, 11, '9/10')
  await writeLog(logsDir, OTHER_SHA, T + 20, 12, '1/10')
  const { world, tracker } = trackerWith({ logsDir })
  world.rows = ledgerRows(11)
  await tracker.refresh()
  world.rows = ledgerRows(12)
  await tracker.refresh()
  assert.equal(tracker.view(T).jobs[0].percent, 10)
})

test('a worktree is named after its main checkout and shows its own branch', async (t) => {
  const root = await temporaryFolder(t)
  const git = path.join(root, 'shop', '.git')
  const own = path.join(git, 'worktrees', 'fix')
  const worktree = path.join(root, 'elsewhere')
  await mkdir(path.join(worktree, 'src'), { recursive: true })
  await mkdir(own, { recursive: true })
  await writeFile(path.join(worktree, '.git'), `gitdir: ${own}\n`)
  await writeFile(path.join(own, 'HEAD'), 'ref: refs/heads/fix/cart\n')
  await writeFile(path.join(own, 'commondir'), '../..\n')
  assert.deepEqual(await placeOf(path.join(worktree, 'src')), { project: 'shop', branch: 'fix/cart' })
})
