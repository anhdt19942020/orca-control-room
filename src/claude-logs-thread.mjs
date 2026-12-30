// Reads the Claude session logs apart from the worker: the first scan covers hundreds of megabytes and would freeze
// the other sections. Hears { ids } (the sessions to watch); posts { activity } and { usage }.
import os from 'node:os'
import path from 'node:path'
import { parentPort } from 'node:worker_threads'
import { createModelUsage } from './model-usage.mjs'
import { defaultOrcaDataDir } from './orca-data-dir.mjs'
import { repeat } from './repeat.mjs'
import { createSessionActivity } from './session-activity.mjs'

const ACTIVITY_EVERY_MS = 5000
const USAGE_EVERY_MS = 5 * 60 * 1000

const claudeDir = path.join(os.homedir(), '.claude')
const root = path.join(claudeDir, 'projects')

let ids = []
parentPort.on('message', (message) => { ids = message.ids })

const activity = createSessionActivity({
  root,
  databaseFile: path.join(defaultOrcaDataDir(), 'agent-session-domain.db'),
  settingsFile: path.join(claudeDir, 'settings.json')
})

repeat(async () => {
  try {
    // Posted without sessions too: silence means that the reading has stopped.
    parentPort.postMessage({ activity: { error: null, byId: ids.length > 0 ? await activity.read(ids) : new Map() } })
  } catch (error) {
    parentPort.postMessage({ activity: { error: error.message, byId: null } })
  }
}, ACTIVITY_EVERY_MS)

const usage = createModelUsage({ root })
let known = { models: [], tokens: null, questions: null }

repeat(async () => {
  let error = null
  try {
    known = await usage.scan()
  } catch (failure) {
    error = failure.message
  }
  parentPort.postMessage({ usage: { ready: true, error, ...known } })
}, USAGE_EVERY_MS)
