import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { defaultOrcaDataDir } from '../src/orca-data-dir.mjs'

test('on macOS the Orca data is in the Application Support folder of the user', () => {
  assert.equal(
    defaultOrcaDataDir({ platform: 'darwin', env: {}, home: path.join('/Users', 'an') }),
    path.join('/Users', 'an', 'Library', 'Application Support', 'orca')
  )
})

test('on Windows the Orca data is in APPDATA', () => {
  const appData = path.join('C:', 'Users', 'an', 'AppData', 'Roaming')
  assert.equal(defaultOrcaDataDir({ platform: 'win32', env: { APPDATA: appData }, home: 'unused' }), path.join(appData, 'orca'))
})
