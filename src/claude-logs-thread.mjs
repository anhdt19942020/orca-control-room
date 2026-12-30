// Reads the Claude session logs apart from the worker: the first scan covers hundreds of megabytes and would freeze
// the other sections. Posts { ready, error, models, tokens, questions }.
import os from 'node:os'
import path from 'node:path'
import { parentPort } from 'node:worker_threads'
import { createModelUsage } from './model-usage.mjs'
import { repeat } from './repeat.mjs'

const USAGE_EVERY_MS = 5 * 60 * 1000

const usage = createModelUsage({ root: path.join(os.homedir(), '.claude', 'projects') })
let known = { models: [], tokens: null, questions: null }

repeat(async () => {
  let error = null
  try {
    known = await usage.scan()
  } catch (failure) {
    error = failure.message
  }
  parentPort.postMessage({ ready: true, error, ...known })
}, USAGE_EVERY_MS)
