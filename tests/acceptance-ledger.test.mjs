import assert from 'node:assert/strict'
import { appendFile, mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { readAcceptance } from '../src/acceptance-ledger.mjs'

const row = (extra) => JSON.stringify({ ts: '2026-12-24T10:00:00+07:00', gate: 'verify-gate', plan: 'plans/x/plan.md', result: 'pass', ...extra })

async function workspace(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'control-room-ledger-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return async (name, lines) => {
    const folder = path.join(root, name)
    await mkdir(path.join(folder, 'plans'), { recursive: true })
    if (lines) await writeFile(path.join(folder, 'plans', 'gate-outcomes.jsonl'), lines.join('\r\n') + '\n')
    return folder
  }
}

test('only dated gate lines are read, with one name for each plan', async (t) => {
  const make = await workspace(t)
  const folder = await make('a', [
    row(), row({ plan: 'plans/y' }), row({ plan: 'z', gate: 'vibe-run', human_waits: 2, unplanned_waits: 0, acs_pass: 9, acs_total: 9 }),
    row({ plan: 'plans\\w\\phase-01.md' }),
    row({ ts: '2026-12-24' }), row({ ts: 'soon' }), row({ gate: 'brse' }), row({ plan: undefined }), 'broken {'
  ])
  const entries = await readAcceptance([{ repo: 'shop', path: folder }, { repo: 'shop', path: path.join(folder, 'none') }])
  assert.deepEqual(entries.map((entry) => entry.plan), ['x', 'y', 'z', 'w'])
  assert.deepEqual(entries[2], { repo: 'shop', plan: 'z', gate: 'vibe-run', at: Date.parse('2026-12-24T10:00:00+07:00'), result: 'pass', criteriaMet: true, unplannedWaits: 0 })
  assert.deepEqual([entries[0].criteriaMet, entries[0].unplannedWaits], [false, null])
})

test('copies and linked folders count once, another repository counts again', async (t) => {
  const make = await workspace(t)
  const first = await make('a', [row(), row()])
  const copy = await make('b', [row(), row({ plan: 'new' })])
  const linked = path.join(path.dirname(first), 'c')
  await mkdir(linked)
  await symlink(path.join(first, 'plans'), path.join(linked, 'plans'), 'junction')
  const trees = [first, copy, linked].map((folder) => ({ repo: 'shop', path: folder }))
  assert.deepEqual((await readAcceptance(trees)).map((entry) => entry.plan), ['x', 'new'])
  assert.equal((await readAcceptance([...trees, { repo: 'blog', path: await make('d', [row()]) }])).length, 3)
})

test('an unchanged file is not read again, a changed one is', async (t) => {
  const make = await workspace(t)
  const folder = await make('a', [row()])
  const file = path.join(folder, 'plans', 'gate-outcomes.jsonl')
  const trees = [{ repo: 'shop', path: folder }]
  const stamp = new Date(2026, 0, 1)
  await utimes(file, stamp, stamp)
  await readAcceptance(trees)
  // Same size and time: the kept content is used.
  await writeFile(file, row({ plan: 'plans/q/plan.md' }) + '\n')
  await utimes(file, stamp, stamp)
  assert.equal((await readAcceptance(trees))[0].plan, 'x')
  await appendFile(file, row({ plan: 'more' }) + '\n')
  assert.deepEqual((await readAcceptance(trees)).map((entry) => entry.plan), ['q', 'more'])
})

test('approvals of the workflow are not help, and criteria that are not all met accept nothing', async (t) => {
  const make = await workspace(t)
  const folder = await make('a', [
    row({ plan: 'a', gate: 'vibe-run', human_waits: 3 }),
    row({ plan: 'b', gate: 'vibe-run', acs_pass: 8, acs_total: 9 }),
    row({ plan: 'c', gate: 'vibe-run', acs_pass: 9, acs_total: 9, acs_conflict: true })
  ])
  const entries = await readAcceptance([{ repo: 'shop', path: folder }])
  assert.deepEqual(entries.map((entry) => [entry.criteriaMet, entry.unplannedWaits]), [[false, null], [false, null], [false, null]])
})

test('no readable ledger is not the same as an empty one', async (t) => {
  const make = await workspace(t)
  assert.equal(await readAcceptance([{ repo: 'shop', path: await make('a') }]), null)
  assert.deepEqual(await readAcceptance([{ repo: 'shop', path: await make('b', [row({ gate: 'brse' })]) }]), [])
})
