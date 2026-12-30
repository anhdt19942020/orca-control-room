import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, link, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createProbe, createProcessReader } from '../src/host-probe.mjs'
import { jobsFrom } from '../src/host-queue.mjs'

const reader = (code) => () => spawn(process.execPath, ['-e', code], { stdio: ['pipe', 'pipe', 'ignore'] })
const ANSWERS = "let n=0;process.stdin.on('data',()=>console.log(JSON.stringify({n:++n,pid:process.pid})))"

test('one reader process answers every reading', async (t) => {
  const probe = createProbe({ start: reader(ANSWERS) })
  t.after(() => probe.stop())
  const first = await probe.read()
  const second = await probe.read()
  assert.deepEqual([first.n, second.n], [1, 2])
  assert.equal(first.pid, second.pid)
})

test('a reader that ends fails that reading, and the next one starts a new process', async (t) => {
  let starts = 0
  const probe = createProbe({ start: () => reader(starts++ === 0 ? 'process.exit(3)' : ANSWERS)() })
  t.after(() => probe.stop())
  await assert.rejects(probe.read(), /ended|closed its input/)
  assert.equal((await probe.read()).n, 1)
})

test('a silent reader is stopped after the time limit', async () => {
  const probe = createProbe({ start: reader('process.stdin.resume()'), timeoutMs: 300 })
  await assert.rejects(probe.read(), /did not answer in time/)
})

test('a stopped reader starts no new process', async () => {
  let starts = 0
  const probe = createProbe({ start: () => { starts += 1; return reader(ANSWERS)() } })
  probe.stop()
  await assert.rejects(probe.read(), /was stopped/)
  assert.equal(starts, 0)
})

test('an error or broken text from the reader rejects', async (t) => {
  const failing = createProbe({ start: reader("process.stdin.on('data',()=>console.log('{\"error\":\"denied\"}'))") })
  const broken = createProbe({ start: reader("process.stdin.on('data',()=>console.log('oops'))") })
  t.after(() => [failing, broken].forEach((probe) => probe.stop()))
  await assert.rejects(failing.read(), /denied/)
  await assert.rejects(broken.read(), /not JSON/)
})

const isMac = process.platform === 'darwin'
const skip = !isMac && process.platform !== 'win32'

// Node under the name of ak, asked to run a script called `host`, has the same command line as a real gate.
async function startGate(t, script) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'dự án '))
  const program = path.join(folder, isMac ? 'ak' : 'ak.exe')
  // On macOS node finds its libraries from its real place, so there it cannot be copied.
  if (isMac) await symlink(process.execPath, program)
  else await link(process.execPath, program).catch(() => copyFile(process.execPath, program))
  await writeFile(path.join(folder, 'host.js'), script)
  const gate = spawn(program, ['host', 'gate', '--', 'node', 'tên có dấu'], { cwd: folder, argv0: isMac ? 'ak' : undefined, stdio: ['pipe', 'pipe', 'inherit'] })
  t.after(async () => {
    gate.stdin.end()
    await once(gate, 'exit')
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })
  await once(gate.stdout, 'data')
  return { gate, folder }
}

const STAY = "process.stdin.on('end', () => process.exit()).resume(); console.log('up')"

test('the real reader finds a waiting gate, its folder and its Vietnamese text', { skip }, async (t) => {
  const { gate, folder } = await startGate(t, STAY)
  const probe = createProcessReader()
  t.after(() => probe.stop())
  const reading = await probe.read()
  assert.ok(reading.threads > reading.processes)
  const [job] = jobsFrom(reading.rows).filter((found) => found.id.startsWith(`${gate.pid}-`))
  assert.equal(job.state, 'waiting')
  assert.equal(job.label, 'node tên có dấu')
  assert.equal(await realpath(job.folder), await realpath(folder))
  assert.ok(Math.abs(Date.now() - job.since) < 60000)
})

test('the real reader sees the command that a gate has started', { skip }, async (t) => {
  const startsChild = `require('node:child_process').spawn(process.execPath, ['-e', 'process.stdin.resume()'], { stdio: ['inherit', 'ignore', 'ignore'] }).on('spawn', () => console.log('up'))`
  const { gate } = await startGate(t, startsChild)
  const probe = createProcessReader()
  t.after(() => probe.stop())
  const reading = await probe.read()
  const [job] = jobsFrom(reading.rows).filter((found) => found.id.startsWith(`${gate.pid}-`))
  assert.equal(job.state, 'running')
})
