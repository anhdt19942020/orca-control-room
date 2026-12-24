// Runs apart from the worker: the first scan reads hundreds of megabytes and would freeze the other sections.
import os from 'node:os'
import path from 'node:path'
import { parentPort } from 'node:worker_threads'
import { createModelUsage } from './model-usage.mjs'
import { repeat } from './repeat.mjs'

const SCAN_EVERY_MS = 5 * 60 * 1000

const usage = createModelUsage({ root: path.join(os.homedir(), '.claude', 'projects') })

let models = []

repeat(async () => {
  let error = null
  try {
    models = await usage.scan()
  } catch (failure) {
    error = failure.message
  }
  parentPort.postMessage({ ready: true, error, models })
}, SCAN_EVERY_MS)
