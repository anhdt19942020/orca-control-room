import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { createAddedLines } from './added-lines.mjs'
import { PERFORMANCE } from './thresholds.mjs'

const SHOWN_MODELS = 4
const QUESTION_TOOL = 'AskUserQuestion'
// A model name that marks an answer written by the program itself.
const NO_MODEL = '<synthetic>'
// Kinds of refused calls that the person did see: they answered no, or stopped the turn.
const SEEN_REFUSALS = new Set(['user-rejected', 'interrupted'])

// claude-opus-5-6 → Opus 5.6; claude-haiku-4-5-20251001 → Haiku 4.5
export function modelName(id) {
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id)
  if (!match) return id
  const [, family, major, minor] = match
  return `${family[0].toUpperCase()}${family.slice(1)} ${minor ? `${major}.${minor}` : major}`
}

// → the parsed line when it can hold an answer, a question or a refused call, else null.
function entryIn(line) {
  const wanted = (line.includes('"usage"') && line.includes('"assistant"')) ||
    line.includes(`"${QUESTION_TOOL}"`) || line.includes('"toolDenialKind"')
  if (!wanted) return null
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

const blocksOf = (message) => (Array.isArray(message?.content) ? message.content : [])

// Only numbers and ids leave a line.
function answerIn({ type, message }, at) {
  if (type !== 'assistant' || !message?.id || !message.usage) return null
  const { input_tokens: input, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: cacheRead, output_tokens: output } = message.usage
  return { id: message.id, model: message.model, input: input ?? 0, cacheWrite: cacheWrite ?? 0, cacheRead: cacheRead ?? 0, output: output ?? 0, at }
}

const questionsIn = ({ type, message }) =>
  type === 'assistant' ? blocksOf(message).filter((block) => block.type === 'tool_use' && block.name === QUESTION_TOOL).map((block) => block.id) : []

const refusalsIn = ({ type, message, toolDenialKind }) =>
  type === 'user' && toolDenialKind && !SEEN_REFUSALS.has(toolDenialKind) ? blocksOf(message).filter((block) => block.type === 'tool_result').map((block) => block.tool_use_id) : []

// → [{ name, percent, messages }], the largest share first, with the small ones joined.
export function modelShares(answers) {
  const byModel = new Map()
  for (const { model, output } of answers) {
    const known = byModel.get(model) ?? { name: modelName(model), output: 0, messages: 0 }
    byModel.set(model, { ...known, output: known.output + output, messages: known.messages + 1 })
  }
  const ranked = [...byModel.values()].filter(({ output }) => output > 0).sort((a, b) => b.output - a.output)
  const all = ranked.reduce((total, { output }) => total + output, 0)
  const rest = ranked.slice(SHOWN_MODELS)
  const other = { name: 'Khác', output: rest.reduce((total, { output }) => total + output, 0), messages: rest.reduce((total, { messages }) => total + messages, 0) }
  const shown = rest.length > 0 ? [...ranked.slice(0, SHOWN_MODELS), other] : ranked
  return shown.map(({ name, output, messages }) => ({ name, percent: Math.round((output / all) * 100), messages }))
}

function tokenSums(answers) {
  const sums = [...answers].filter(({ model }) => model !== NO_MODEL).reduce((sum, answer) => ({
    input: sum.input + answer.input,
    cacheWrite: sum.cacheWrite + answer.cacheWrite,
    cacheRead: sum.cacheRead + answer.cacheRead,
    output: sum.output + answer.output
  }), { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 })
  return { total: sums.input + sums.cacheWrite + sums.cacheRead + sums.output, ...sums }
}

// Reads the Claude session logs below `root`. Every scan reads only what was added since the last one.
// Keeps the model, sizes and time of each answer and the ids of questions in memory; never the text.
export function createModelUsage({ root, now = Date.now }) {
  const readLines = createAddedLines()
  const answers = new Map()
  // Tool call id → time of the line.
  const asked = new Map()
  const refused = new Map()

  // A resumed session copies old lines to a new file, so everything is kept by its id.
  function add(line, since) {
    const entry = entryIn(line)
    const at = Date.parse(entry?.timestamp)
    if (!(at >= since)) return
    // One answer is logged on several lines.
    const answer = answerIn(entry, at)
    if (answer && !(answers.get(answer.id)?.output >= answer.output)) answers.set(answer.id, answer)
    for (const id of questionsIn(entry)) asked.set(id, Math.min(at, asked.get(id) ?? at))
    for (const id of refusalsIn(entry)) refused.set(id, at)
  }

  function forget(since) {
    for (const [id, { at }] of answers) if (at < since) answers.delete(id)
    for (const times of [asked, refused]) for (const [id, at] of times) if (at < since) times.delete(id)
  }

  async function scan() {
    const since = now() - PERFORMANCE.windowMs
    const names = await readdir(root, { recursive: true })
    for (const name of names.filter((found) => found.endsWith('.jsonl'))) {
      const file = path.join(root, name)
      // A log can be removed between the listing and the reading.
      const info = await stat(file).catch(() => null)
      if (info && info.mtimeMs >= since) await readLines(file, info.size, (line) => add(line, since)).catch(() => null)
    }
    forget(since)
    return {
      models: modelShares(answers.values()),
      tokens: tokenSums(answers.values()),
      // A refused question was never shown to anybody.
      questions: [...asked.keys()].filter((id) => !refused.has(id)).length
    }
  }

  return { scan }
}
