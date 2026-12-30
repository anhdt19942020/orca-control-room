import assert from 'node:assert/strict'
import { test } from 'node:test'
import { jobsFrom } from '../src/host-queue.mjs'
import { foldersFrom, rowsFrom } from '../src/mac-process-reader.mjs'

const GATE = '48858 48857 Wed Dec 30 17:02:12 2026     ak host gate --max-wait 14s -- sleep 6'
const child = (command) => `48860 48858 Wed Dec 30 17:02:13 2026     ${command}`
const stateWith = (...lines) => jobsFrom(rowsFrom(lines.join('\n'))).map((job) => job.state)

test('a gate runs once its command has started', () => {
  const [job, ...others] = jobsFrom(rowsFrom([GATE, child('/bin/sleep 6')].join('\n')))
  assert.deepEqual(others, [])
  assert.equal(job.state, 'running')
  assert.equal(job.label, 'sleep 6')
  assert.equal(job.since, Date.UTC(2026, 11, 30, 17, 2, 13))
})

// The command lines were captured under a gate that was waiting.
test('a gate that only measures the machine still waits', () => {
  for (const command of ['/usr/sbin/iostat -d -C -c 4 -w 1', '/bin/ps -axww -o pid=,ppid=,ucomm=,args=', '/usr/bin/vm_stat', '(ioreg)', '<defunct>']) {
    assert.deepEqual(stateWith(GATE, child(command)), ['waiting'], command)
  }
})

test('a child that has not become its command yet is neither a start nor a second gate', () => {
  assert.deepEqual(stateWith(GATE, child('ak host gate --max-wait 14s -- sleep 6')), ['waiting'])
})

test('a gate that was asked to run a measuring tool runs it', () => {
  assert.deepEqual(stateWith(GATE.replace('sleep 6', 'iostat -w 1'), child('/usr/sbin/iostat -w 1')), ['running'])
})

test('a shell that only mentions a gate is not one', () => {
  const rows = rowsFrom('    5     1 Sat Jan  2 08:02:12 2027     /bin/zsh -c ak host gate -- sleep 6')
  assert.equal(rows[0].startedAt, Date.UTC(2027, 0, 2, 8, 2, 12))
  assert.deepEqual(jobsFrom(rows), [])
})

test('folders are read per process, spaces and accents included', () => {
  assert.deepEqual(foldersFrom('p12\nfcwd\nn/private/tmp/dự án x\np34\nfcwd\nn/\n'), new Map([[12, '/private/tmp/dự án x'], [34, '/']]))
})
