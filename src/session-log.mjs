// Turns the lines of one Claude session log into what the session is doing now.
// Keeps names, short labels, counts and the first readable line of a repeated error; nothing else of the conversation or
// of the output of a tool.
import { RISKS } from './thresholds.mjs'

const RELEVANT = ['"type":"assistant"', '"type":"user"', '"type":"api-request"', '"type":"call-started"', '"compact_boundary"']
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
const SHELL_TOOLS = new Set(['Bash', 'PowerShell'])
const READ_TOOLS = new Set(['Read', 'Grep', 'Glob'])
// Claude Code logs when these really start, after hooks and permission. Other tools run without such a line.
const START_IS_LOGGED = new Set(['Bash', 'PowerShell', 'Edit', 'Write'])
// Housekeeping calls say nothing about the work, so the label of the call before them stays.
const HOUSEKEEPING = /^(?:ToolSearch|TodoWrite|Task(?:Create|Update|List|Get|Stop|Output))$/
const SHOWN_COMMAND_LENGTH = 120
const SHOWN_ERROR_LENGTH = 160
const SHOWN_QUESTION_LENGTH = 300
const SIGNATURE_LINES = 40
// Longer texts are cut before they are compared, because the patterns get slow on them.
const COMPARED_COMMAND_LENGTH = 2000
const COMPARED_OUTPUT_LENGTH = 20000
// A test that passed can have an error in its name.
const PASSED = /^(?:[✔✓√]|ok\b|PASS\b)/
const NAMES_AN_ERROR = /error|fail|exception|not ok|denied|cannot|fatal|panic|assert|unable|missing|invalid|not found|[✖✕✗×]|lỗi/i
const KEPT_STREAKS = 50

// Lines of a user turn that no person typed as a request.
const NOT_A_PROMPT = /^\s*<(?:local-command-stdout|local-command-stderr|bash-stdout|bash-stderr)>/
const INTERRUPTION = /^\s*\[Request interrupted/

const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g
const VOLATILE = [
  [/(?:[A-Za-z]:)?[^\s'"]*[\\/](?:Temp|tmp)[\\/][^\s'"]*/gi, '<tmp>'],
  [/\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?|\b\d\d:\d\d:\d\d(?:\.\d+)?\b/g, '<time>'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>'],
  [/\b(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{7,}\b/gi, '<id>'],
  [/\b\d+(?:\.\d+)?\s?(?:ms|s|m|min)\b/g, '<duration>'],
  [/:\d+(?::\d+)?\b|\bline \d+/gi, '<line>'],
  [/\b\d{7,}\b/g, '<id>']
]

// A test or build command is recognised by the word that starts a command, not by words further along.
const WRAPPERS = [
  /^[\s(]+/,
  /^[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)\s+/,
  /^ak\s+host\s+gate\s+(?:--\s+)?/,
  /^rtk\s+(?:proxy\s+)?/,
  /^(?:npx|time|cross-env|pnpm\s+exec|timeout\s+\S+)\s+/,
  /^docker(?:\s+compose)?\s+exec\s+(?:-\S+\s+)*\S+\s+/,
  /^php\s+(?:-d\s*\S+\s+)*(?=\S)/,
  /^python3?\s+-m\s+/,
  // The folder of the program: vendor/bin/phpunit is phpunit.
  /^[^\s"']*[\\/](?=[^\s\\/]+(?:\s|$))/
]
const TEST_COMMAND = /^(?:node\s+(?:-\S+\s+)*--test(?:\s|$)|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test(?![\w-])|(?:vitest|jest|phpunit|pest|pytest)(?![\w-])|artisan\s+test(?![\w-])|(?:go|cargo|playwright)\s+test(?![\w-])|(?:(?:node|bash|sh)\s+)?\S*(?:ledger-test-run|run-tests)(?![\w-]))/
const BUILD_COMMAND = /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?build(?![\w-])|npm\s+(?:ci|install)(?![\w-])|composer\s+install(?![\w-])|tsc(?![\w-])|(?:vite|cargo|go)\s+build(?![\w-])|docker(?:\s+(?:compose|buildx))?\s+build(?![\w-]))/
const COMMAND_PARTS = /(?:"(?:\\.|[^"\\])*"|'[^']*'|[^"'&;|\n])+/g

function unwrapped(part) {
  const shorter = WRAPPERS.reduce((text, wrapper) => text.replace(wrapper, ''), part)
  return shorter === part ? part : unwrapped(shorter)
}

function shellStep(command) {
  const parts = (command.match(COMMAND_PARTS) ?? []).map(unwrapped)
  if (parts.some((part) => TEST_COMMAND.test(part))) return 'Chạy test'
  return parts.some((part) => BUILD_COMMAND.test(part)) ? 'Build' : 'Chạy lệnh'
}

function stepOf(name, input) {
  if (READ_TOOLS.has(name)) return 'Đọc mã'
  if (EDIT_TOOLS.has(name)) return 'Sửa code'
  if (SHELL_TOOLS.has(name)) return shellStep(String(input.command ?? ''))
  if (name !== 'Agent') return null
  return /review/i.test(`${input.subagent_type ?? ''} ${input.description ?? ''}`) ? 'Review' : 'Chạy agent phụ'
}

const fileName = (file) => String(file ?? '').split(/[\\/]/).pop()
const firstLine = (text) => String(text ?? '').trim().split('\n')[0].slice(0, SHOWN_COMMAND_LENGTH)

function activityOf(name, input) {
  if (SHELL_TOOLS.has(name) || name === 'Agent') return firstLine(input.description) || firstLine(input.command) || name
  if (EDIT_TOOLS.has(name)) return `Sửa ${fileName(input.file_path ?? input.notebook_path)}`
  if (name === 'Read') return `Đọc ${fileName(input.file_path)}`
  if (name === 'Grep' || name === 'Glob') return 'Tìm trong mã'
  if (name === 'Skill') return `Dùng skill ${input.skill ?? ''}`.trim()
  return name.replace(/^mcp__.+?__/, '')
}

const withoutVolatile = (text) => VOLATILE.reduce((left, [pattern, word]) => left.replace(pattern, word), text.replace(ANSI, ''))

// → what was tried: its key for comparing attempts, and its name for a person.
function operationOf(name, input) {
  const target = String(input.file_path ?? input.notebook_path ?? input.command ?? JSON.stringify(input)).slice(0, COMPARED_COMMAND_LENGTH)
  return { key: `${name} ${withoutVolatile(target)}`, label: `${name} ${firstLine(target)}` }
}

// Commands say what went wrong at the start of their output, test runners at the end.
function startAndEnd(text) {
  if (text.length <= COMPARED_OUTPUT_LENGTH) return text
  return `${text.slice(0, COMPARED_OUTPUT_LENGTH / 2)}\n${text.slice(-COMPARED_OUTPUT_LENGTH / 2)}`
}

// A runner prints its own name first, so the lines that name an error are compared, or all when none does.
function errorOf(text) {
  const all = startAndEnd(text).replace(ANSI, '').split('\n').map((line) => line.replace(/<\/?[a-z_-]+>/g, '').trim()).filter(Boolean)
  const told = all.filter((line) => !/^Exit code \d+$/.test(line))
  const named = told.filter((line) => NAMES_AN_ERROR.test(line) && !PASSED.test(line))
  const lines = named.length > 0 ? named : told
  const signature = withoutVolatile(lines.slice(0, SIGNATURE_LINES).join('\n'))
  const readable = lines[0] ?? all[0] ?? ''
  return { signature, readable: readable.slice(0, SHOWN_ERROR_LENGTH) }
}

const count = (text, pattern) => Number(pattern.exec(text)?.[1] ?? 0)
const lastCount = (text, pattern) => [...text.matchAll(pattern)].at(-1)?.[1]

// → { passed, total } from what a test runner printed, or null. Only numbers leave this function.
export function testCounts(output) {
  const text = output.replace(ANSI, '')
  const nodeTotal = lastCount(text, /^(?:#|ℹ) tests (\d+)/gm)
  const nodePassed = lastCount(text, /^(?:#|ℹ) pass (\d+)/gm)
  if (nodeTotal !== undefined && nodePassed !== undefined) return { passed: Number(nodePassed), total: Number(nodeTotal) }
  const ok = /\bOK \((\d+) tests?,/.exec(text)
  if (ok) return { passed: Number(ok[1]), total: Number(ok[1]) }
  const phpunit = /^.*\bTests: (\d+), Assertions: \d+.*$/m.exec(text)
  if (phpunit) {
    const notPassed = ['Failures', 'Errors', 'Skipped', 'Incomplete'].reduce((sum, word) => sum + count(phpunit[0], new RegExp(`${word}: (\\d+)`)), 0)
    return { passed: Number(phpunit[1]) - notPassed, total: Number(phpunit[1]) }
  }
  // jest, vitest and pest have a "Tests" line; pytest ends with its counts and the time it took.
  const summary = /^\s*Tests:?\s+(.*\b(?:passed|failed)\b.*)$/m.exec(text)?.[1] ??
    /^[=\s]*((?:\d+ (?:failed|passed|skipped|errors?|warnings?|deselected|xfailed|xpassed),? ?)+) in [\d.]+/m.exec(text)?.[1]
  if (!summary) return null
  const passed = count(summary, /(\d+) passed/)
  const stated = count(summary, /(\d+) total/) || count(summary, /\((\d+)\)/)
  const summed = passed + count(summary, /(\d+) failed/) + count(summary, /(\d+) errors?/) + count(summary, /(\d+) skipped/)
  return { passed, total: stated || summed }
}

const textOf = (content) => {
  if (typeof content === 'string') return content
  return (content ?? []).map((block) => block.text ?? '').join('\n')
}

const lineCount = (text) => (text ? String(text).replace(/\n$/, '').split('\n').length : 0)
const wholeFile = (content) => ({ added: lineCount(content), removed: 0, ranges: content ? [[1, lineCount(content)]] : [] })

function fromPatch(hunks) {
  const lines = hunks.flatMap((hunk) => hunk.lines ?? [])
  return {
    added: lines.filter((line) => line.startsWith('+')).length,
    removed: lines.filter((line) => line.startsWith('-')).length,
    ranges: hunks.map(({ newStart, newLines }) => [newStart, newStart + Math.max(newLines, 1) - 1])
  }
}

// Without a patch only the replaced text is known, not where it is in the file.
function fromReplacement({ old_string: before = '', new_string: after = '' }) {
  const [old, next] = [before.split('\n'), after.split('\n')]
  const shorter = Math.min(old.length, next.length)
  let head = 0
  while (head < shorter && old[head] === next[head]) head += 1
  let tail = 0
  while (tail < shorter - head && old.at(-1 - tail) === next.at(-1 - tail)) tail += 1
  return { added: next.length - head - tail, removed: old.length - head - tail, ranges: [] }
}

function changeOf(input, result) {
  if (result?.type === 'create') return wholeFile(result.content)
  if (Array.isArray(result?.structuredPatch)) return fromPatch(result.structuredPatch)
  // Logs of subagents have no result object, so the request is all there is.
  if (typeof input.content === 'string') return wholeFile(input.content)
  const replacements = input.edits ?? [input.new_source === undefined ? input : { new_string: input.new_source }]
  return replacements.map(fromReplacement).reduce((sum, change) => ({ added: sum.added + change.added, removed: sum.removed + change.removed, ranges: [] }), { added: 0, removed: 0, ranges: [] })
}

export function createSessionLog() {
  const seenCalls = new Set()
  const openCalls = new Map()
  const startTimes = new Map()
  const writes = new Map()
  const streaks = new Map()
  let hasStartLines = false
  let model = null
  let contextTokens = null
  let compactions = 0
  let lastProgressAt = null
  let thinkingSince = null
  let lastCall = null
  let tests = null
  let added = 0
  let removed = 0

  const progress = (at) => {
    if (at !== null && !(at <= lastProgressAt)) lastProgressAt = at
  }

  // Calls from before a new prompt that still have no result once the model is asked again will never get one.
  function dropAbandoned() {
    for (const [id, call] of openCalls) if (call.beforePrompt) openCalls.delete(id)
  }

  function addAnswer({ message, isSidechain }, at) {
    progress(at)
    dropAbandoned()
    thinkingSince = null
    const { model: answered, usage, content } = message ?? {}
    if (!isSidechain && usage && answered && answered !== '<synthetic>') {
      model = answered
      contextTokens = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.output_tokens ?? 0)
    }
    if (!Array.isArray(content)) return
    content.filter((block) => block.type === 'tool_use' && !seenCalls.has(block.id)).forEach(({ id, name = '', input }) => {
      const asked = input ?? {}
      seenCalls.add(id)
      const call = { activity: activityOf(name, asked), step: stepOf(name, asked) }
      if (!HOUSEKEEPING.test(name)) lastCall = call
      openCalls.set(id, { ...call, name, input: asked, at, beforePrompt: false })
    })
  }

  function recordAttempt(call, failed, text) {
    const { key, label } = operationOf(call.name, call.input)
    if (!failed) {
      streaks.delete(key)
      for (const [other, streak] of streaks) {
        streak.since += 1
        if (streak.since >= RISKS.movedOnAfterSteps) streaks.delete(other)
      }
      return
    }
    const { signature, readable } = errorOf(text)
    const known = streaks.get(key)
    // Put back at the end, so that the last entry is the operation that failed last.
    streaks.delete(key)
    streaks.set(key, { signature, count: known?.signature === signature ? known.count + 1 : 1, operation: label, error: readable, since: 0 })
    if (streaks.size > KEPT_STREAKS) streaks.delete(streaks.keys().next().value)
  }

  function recordWrite(call, result, at) {
    const file = result?.filePath ?? call.input.file_path ?? call.input.notebook_path
    if (!file) return
    const change = changeOf(call.input, result)
    added += change.added
    removed += change.removed
    writes.set(file, { file, at, ranges: change.ranges })
  }

  function addResult(block, line, at) {
    const call = openCalls.get(block.tool_use_id)
    if (!call) return
    openCalls.delete(block.tool_use_id)
    startTimes.delete(block.tool_use_id)
    const denied = Boolean(line.toolDenialKind)
    const failed = denied || Boolean(block.is_error)
    const text = failed || call.step === 'Chạy test' ? textOf(block.content) : ''
    recordAttempt(call, failed, text)
    if (call.step === 'Chạy test' && !denied && !line.toolUseResult?.backgroundTaskId) tests = testCounts(text)
    if (EDIT_TOOLS.has(call.name) && !failed) recordWrite(call, line.toolUseResult, at)
  }

  function addPrompt() {
    lastCall = null
    streaks.clear()
    for (const call of openCalls.values()) call.beforePrompt = true
  }

  function addUser(line, at) {
    const content = line.message?.content
    const results = Array.isArray(content) ? content.filter((block) => block.type === 'tool_result') : []
    if (results.length > 0) {
      progress(at)
      return results.forEach((block) => addResult(block, line, at))
    }
    const text = textOf(content)
    if (INTERRUPTION.test(text)) {
      thinkingSince = null
      return openCalls.clear()
    }
    const written = line.isMeta || line.isCompactSummary || (line.origin?.kind ?? 'human') !== 'human' || NOT_A_PROMPT.test(text)
    if (written) return
    progress(at)
    addPrompt()
  }

  const handlers = {
    assistant: addAnswer,
    user: addUser,
    'api-request': (line, at) => {
      dropAbandoned()
      thinkingSince = at
    },
    'call-started': (line, at) => {
      hasStartLines = true
      startTimes.set(line.toolUseId, at)
      progress(at)
    },
    system: (line) => {
      if (line.subtype !== 'compact_boundary') return
      compactions += 1
      contextTokens = line.compactMetadata?.postTokens ?? null
      thinkingSince = null
    }
  }

  function add(text) {
    if (!RELEVANT.some((part) => text.includes(part))) return
    try {
      const line = JSON.parse(text)
      const at = Date.parse(line.timestamp)
      handlers[line.type]?.(line, Number.isFinite(at) ? at : null)
    } catch {
      // A broken line says nothing.
    }
  }

  const hasStarted = ([id, call]) => startTimes.has(id) || !hasStartLines || !START_IS_LOGGED.has(call.name)

  function question() {
    const asked = [...openCalls.values()].find((call) => call.name === 'AskUserQuestion')
    const questions = Array.isArray(asked?.input.questions) ? asked.input.questions : []
    const text = questions.map((one) => one?.question).filter(Boolean).join(' · ')
    return asked ? { text: text.slice(0, SHOWN_QUESTION_LENGTH), askedAt: asked.at } : null
  }

  function view() {
    const calls = [...openCalls]
    const [id, running] = calls.find(hasStarted) ?? []
    // Calls of one answer start one after the other, so the first one is what the others wait for.
    const [, awaiting] = calls.find((entry) => !hasStarted(entry)) ?? []
    const repeated = [...streaks.values()].findLast((streak) => streak.count >= RISKS.repeatedErrors)
    return {
      model,
      contextTokens,
      compactions,
      lastProgressAt,
      thinkingSince,
      running: running ? { name: running.name, description: running.activity, startedAt: startTimes.get(id) ?? running.at } : null,
      // A call that was asked for but has not started: a hook or a permission holds it.
      awaiting: awaiting?.activity ?? null,
      question: question(),
      activity: lastCall?.activity ?? null,
      step: running ? running.step : thinkingSince !== null ? 'Suy luận' : lastCall?.step ?? null,
      tests,
      edits: writes.size > 0 ? { added, removed, files: writes.size } : null,
      writes: [...writes.values()],
      repeatedError: repeated ? { count: repeated.count, operation: repeated.operation, error: repeated.error } : null
    }
  }

  return { add, view }
}
