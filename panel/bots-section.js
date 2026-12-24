// "Model cho bot": tick bots, then give them one agent, model and effort.
import { failure, matchingByWords, note, radioHtml } from './form-parts.js'
import { escapeHtml, setHtml } from './html.js'

const MATCH_LIMIT = 8

export function botsSummary(total, ticked) {
  if (total === 0) return ''
  return ticked > 0 ? `đã chọn ${ticked}/${total}` : `${total} bot`
}

export function botsStatusHtml({ ready, error, rows }) {
  if (error) return failure(`Không đọc được danh sách bot: ${escapeHtml(error)}`)
  if (!ready) return note('Đang đọc danh sách bot…')
  if (rows.length === 0) return note('Chưa có bot nào trong Orca.')
  return ''
}

const effortText = (effort) => (effort === undefined ? 'effort chưa rõ' : effort ?? 'effort mặc định')
const agentText = (agent) => agent ?? 'agent chưa rõ'
const launchText = (agent, model, effort) => `${agentText(agent)} · ${model ?? 'model mặc định'} · ${effortText(effort)}`

// A saved state that cannot be read is said to be unknown, never guessed.
export const botText = ({ agent, launch }) => (launch ? launchText(agent, launch.model, launch.effort) : `${agentText(agent)} · model chưa rõ`)

export const newBotsForm = () => ({
  ticked: [],
  // What the person picked; until then the agent that the ticked bots share is used.
  agent: null,
  model: null,
  effort: '',
  search: '',
  agents: null,
  agentsAsked: false,
  agentsError: null,
  pools: {},
  saving: false,
  result: null
})

const changed = (state, values) => ({ ...state, result: null, ...values })

export const tickBots = (state, ticked) => changed(state, { ticked })
export const chooseAgent = (state, agent) => changed(state, { agent, model: null, effort: '', search: '' })
export const chooseModel = (state, model) => changed(state, { model })
export const chooseEffort = (state, effort) => changed(state, { effort })
export const typeSearch = (state, search) => ({ ...state, search })

export const keptTicks = (ticked, rows) => ticked.filter((id) => rows.some((row) => row.id === id))

const tickedBots = ({ ticked }, rows) => rows.filter((row) => ticked.includes(row.id))

export function agentOf(state, rows) {
  if (state.agent) return state.agent
  const shared = new Set(tickedBots(state, rows).map((bot) => bot.agent))
  if (shared.size !== 1) return null
  const [agent] = shared
  // An agent that is no longer installed cannot be a target.
  return !state.agents || state.agents.some(({ id }) => id === agent) ? agent : null
}

const entryOf = (state, rows) => state.pools[agentOf(state, rows)]?.models?.find((model) => model.id === state.model)

// An effort that the chosen model does not have falls back to "Giữ nguyên".
const effortOf = (state, rows) => (entryOf(state, rows)?.efforts?.some(({ value }) => value === state.effort) ? state.effort : '')

// The effort that the bot has after the change; null is the default of the model, undefined is not known.
export function effortAfter(bot, { agent, efforts = [], effort }) {
  if (effort) return effort
  // Orca clears the options of a bot that changes agent, and an effort that the new model does not have.
  if (bot.agent !== agent || efforts.length === 0) return null
  // The bot keeps an effort that could not be read.
  if (!bot.launch) return undefined
  return efforts.some(({ value }) => value === bot.launch.effort) ? bot.launch.effort : null
}

export function saveInput(state, rows) {
  const bots = tickedBots(state, rows)
  const entry = entryOf(state, rows)
  if (bots.length === 0 || !entry) return null
  const effort = effortOf(state, rows)
  return { bots: bots.map(({ id }) => id), agent: agentOf(state, rows), model: entry.id, ...(effort && { effort }) }
}

export const canApply = (state, rows) => !state.saving && saveInput(state, rows) !== null

export function previewLines(state, rows) {
  const entry = entryOf(state, rows)
  if (!entry) return []
  const agent = agentOf(state, rows)
  const target = { agent, efforts: entry.efforts, effort: effortOf(state, rows) }
  return tickedBots(state, rows).map((bot) => {
    const effort = effortAfter(bot, target)
    const same = bot.agent === agent && bot.launch?.model === entry.id && bot.launch.effort === effort
    return `${bot.name}: ${botText(bot)} → ${launchText(agent, entry.id, effort)}${same ? ' (không đổi)' : ''}`
  })
}

export function modelChoices(models, search, chosenId) {
  if (models.length <= MATCH_LIMIT) return { shown: models, more: 0, none: false }
  // Without a search the pool is shown from its start, where Orca puts the current models.
  const matches = search.trim() ? matchingByWords(models, search) : models
  const shown = matches.slice(0, MATCH_LIMIT)
  const chosen = models.find((model) => model.id === chosenId)
  // The ticked model stays in sight when the search no longer matches it.
  if (chosen && !shown.includes(chosen)) shown.unshift(chosen)
  const more = matches.filter((model) => !shown.includes(model)).length
  return { shown, more, none: search.trim() !== '' && matches.length === 0 }
}

export const botListHtml = (rows) =>
  rows
    .map(
      (bot) =>
        `<label class="choice"><input type="checkbox" name="bot" value="${escapeHtml(bot.id)}">` +
        `<span><b>${escapeHtml(bot.name)}${bot.paused ? ' · tạm dừng' : ''}</b>` +
        `<small class="muted bot-launch">${escapeHtml(botText(bot))}</small></span></label>`
    )
    .join('')

export function resultHtml(result) {
  if (!result) return ''
  // An answer can be lost after the worker changed some bots.
  if (result.error) return `<p class="error" role="alert">${escapeHtml(result.error)}</p>${note('Một số bot có thể đã đổi, hãy xem lại danh sách.')}`
  // The bots that were changed are counted also when another one was refused.
  const done = result.saved > 0 ? `<p class="muted" role="status">Đã đổi ${result.saved} bot.</p>` : ''
  return done + result.failures.map(({ name, error }) => `<p class="error" role="alert">${escapeHtml(name)}: ${escapeHtml(error)}</p>`).join('')
}

function agentsHtml({ agents, agentsError }) {
  if (agentsError) return failure(escapeHtml(agentsError))
  if (!agents) return note('Đang đọc danh sách agent…')
  return agents.map(({ id, name }) => radioHtml('bot-agent', id, escapeHtml(name || id))).join('')
}

const modelRadio = ({ id, label }) =>
  radioHtml('bot-model', id, `${escapeHtml(id)}${label && label !== id ? ` <small class="muted">${escapeHtml(label)}</small>` : ''}`)

function searchHtml(pool) {
  if (!(pool?.models?.length > MATCH_LIMIT)) return ''
  const text = `Tìm trong ${pool.models.length} model…`
  return `<input type="search" name="bot-search" placeholder="${text}" aria-label="${text}" autocomplete="off" spellcheck="false">`
}

function modelsHtml(state, agent) {
  if (!agent) return note('Chọn agent trước.')
  const pool = state.pools[agent]
  if (pool?.error) return failure(escapeHtml(pool.error))
  if (!pool?.models) return note('Đang đọc kho model của Orca…')
  const { shown, more, none } = modelChoices(pool.models, state.search, state.model)
  const rest = more > 0 ? note(`còn ${more} model nữa, gõ để lọc`) : ''
  return shown.map(modelRadio).join('') + rest + (none ? note('Không có model nào khớp.') : '')
}

function effortHtml(entry) {
  if (!entry?.efforts?.length) return ''
  const choices = [{ value: '', label: 'Giữ nguyên' }, ...entry.efforts]
  const radios = choices.map(({ value, label }) => radioHtml('bot-effort', value, escapeHtml(label || value))).join('')
  return `<fieldset><legend>Effort</legend><div class="tiers">${radios}</div></fieldset>`
}

export function formParts(state, rows) {
  const agent = agentOf(state, rows)
  return {
    heading: `Đổi ${tickedBots(state, rows).length} bot đã chọn sang`,
    agents: agentsHtml(state),
    search: searchHtml(state.pools[agent]),
    models: modelsHtml(state, agent),
    effort: effortHtml(entryOf(state, rows)),
    preview: previewLines(state, rows)
      .map((line) => `<p>${escapeHtml(line)}</p>`)
      .join('')
  }
}

export const botsShellHtml = () =>
  '<label class="choice bot-all"><input type="checkbox" name="bot-all"><span>Chọn tất cả</span></label>' +
  '<div data-part="list"></div>' +
  '<div data-part="result"></div>' +
  '<div class="bot-form" hidden>' +
  '<p class="bot-heading" data-part="heading"></p>' +
  '<fieldset><legend>Agent</legend><div data-part="agents"></div></fieldset>' +
  '<fieldset><legend>Model</legend><div data-part="search"></div><div data-part="models"></div></fieldset>' +
  '<div data-part="effort"></div>' +
  '<div data-part="preview" aria-live="polite"></div>' +
  '<div class="bot-buttons"><button type="button" data-action="apply"></button><button type="button" data-action="clear">Bỏ chọn</button></div>' +
  '<p class="muted">Áp dụng cho chat và automation mới của bot. Chat đang mở theo mặc định của bot có thể đổi ở lượt kế tiếp.</p>' +
  '</div>'

export function createBotsEditor({ container, request, onSaved }) {
  let rows = []
  let state = newBotsForm()
  // A new number each time the form closes, so an answer for a closed one is dropped.
  let session = 0

  container.innerHTML = botsShellHtml()
  const summary = container.closest('section').querySelector('#bots-summary')
  const form = container.querySelector('.bot-form')
  const all = container.querySelector('[name="bot-all"]')
  const applyButton = container.querySelector('[data-action="apply"]')
  const part = (name) => container.querySelector(`[data-part="${name}"]`)

  // Only the parts that changed are written, and what the person holds is set on the fields, not in the HTML.
  function render() {
    const focused = container.contains(document.activeElement) ? document.activeElement : null
    const count = state.ticked.length
    setHtml(summary, botsSummary(rows.length, count))
    setHtml(part('list'), botListHtml(rows))
    setHtml(part('result'), resultHtml(state.result))
    Object.entries(formParts(state, rows)).forEach(([name, html]) => setHtml(part(name), html))
    form.hidden = count === 0
    all.checked = count > 0 && count === rows.length
    all.indeterminate = count > 0 && count < rows.length
    container.querySelectorAll('[name="bot"]').forEach((input) => {
      input.checked = state.ticked.includes(input.value)
    })
    const picked = { 'bot-agent': agentOf(state, rows), 'bot-model': state.model, 'bot-effort': effortOf(state, rows) }
    container.querySelectorAll('input[type="radio"]').forEach((input) => {
      input.checked = input.value === picked[input.name]
    })
    const search = container.querySelector('[name="bot-search"]')
    if (search && search !== focused && search.value !== state.search) search.value = state.search
    container.querySelectorAll('input').forEach((input) => {
      input.disabled = state.saving
    })
    setHtml(applyButton, `Áp dụng cho ${count} bot`)
    applyButton.setAttribute('aria-disabled', String(!canApply(state, rows)))
    if (!focused) return
    if (!focused.isConnected) {
      container.querySelector(`[name="${focused.name}"][value="${CSS.escape(focused.value)}"]`)?.focus()
    }
    // The form that held the focus is gone.
    if (form.hidden && form.contains(focused)) all.focus()
  }

  function setState(next) {
    if (next.ticked.length === 0) {
      session += 1
      state = { ...newBotsForm(), saving: next.saving, result: next.result }
    } else {
      state = next
    }
    render()
    loadMissing()
  }

  async function loadAgents() {
    const opened = session
    setState({ ...state, agentsAsked: true })
    let answer
    try {
      answer = { agents: (await request('bots.agents', {})).agents }
    } catch (error) {
      answer = { agentsError: error.message }
    }
    if (opened === session) setState({ ...state, ...answer })
  }

  async function loadPool(agent) {
    const opened = session
    setState({ ...state, pools: { ...state.pools, [agent]: {} } })
    let answer
    try {
      answer = { models: (await request('bots.models', { agent })).models }
    } catch (error) {
      answer = { error: error.message }
    }
    if (opened === session) setState({ ...state, pools: { ...state.pools, [agent]: answer } })
  }

  function loadMissing() {
    if (state.ticked.length === 0) return
    if (!state.agentsAsked) return loadAgents()
    const agent = agentOf(state, rows)
    if (agent && !state.pools[agent]) loadPool(agent)
  }

  async function apply() {
    if (!canApply(state, rows)) return
    const input = saveInput(state, rows)
    setState({ ...state, saving: true, result: null })
    let results
    try {
      results = (await request('bots.save', input)).results
      if (!Array.isArray(results)) throw new Error('Không đọc được kết quả.')
    } catch (error) {
      // The worker may have changed some bots before the answer was lost, so the list is read again.
      setState({ ...state, saving: false, result: { error: error.message } })
      onSaved()
      return
    }
    const saved = results.filter(({ ok }) => ok).map(({ id }) => id)
    const failures = results.filter(({ ok }) => !ok)
    setState({ ...state, saving: false, ticked: state.ticked.filter((id) => !saved.includes(id)), result: { saved: saved.length, failures } })
    onSaved()
  }

  container.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action
    if (action === 'apply') apply()
    if (action === 'clear' && !state.saving) setState(tickBots(state, []))
  })

  container.addEventListener('change', ({ target }) => {
    if (target.name === 'bot-all') setState(tickBots(state, target.checked ? rows.map(({ id }) => id) : []))
    if (target.name === 'bot') {
      const others = state.ticked.filter((id) => id !== target.value)
      setState(tickBots(state, target.checked ? [...others, target.value] : others))
    }
    if (target.name === 'bot-agent') {
      // Choosing an agent again asks again for a pool that failed.
      const { [target.value]: pool, ...pools } = state.pools
      setState(chooseAgent({ ...state, pools: pool?.error ? pools : state.pools }, target.value))
    }
    if (target.name === 'bot-model') setState(chooseModel(state, target.value))
    if (target.name === 'bot-effort') setState(chooseEffort(state, target.value))
  })

  container.addEventListener('input', ({ target }) => {
    if (target.name === 'bot-search') setState(typeSearch(state, target.value))
  })

  container.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || state.ticked.length === 0 || state.saving) return
    // In a search field with text, Escape clears the text.
    if (event.target.name === 'bot-search' && event.target.value) return
    event.preventDefault()
    setState(tickBots(state, []))
  })

  return {
    update(nextRows) {
      rows = nextRows
      setState({ ...state, ticked: keptTicks(state.ticked, rows) })
    }
  }
}
