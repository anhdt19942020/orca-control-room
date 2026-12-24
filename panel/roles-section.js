import { escapeHtml, setHtml } from './html.js'

const ROLES = [
  { id: 'fix', name: 'Viết code' },
  { id: 'grade', name: 'Review' },
  { id: 'general', name: 'Dò mã' }
]
const TIERS = [[1, '1 nhẹ'], [2, '2 vừa'], [3, '3 mạnh']]
const MATCH_LIMIT = 8
const COST_MIN = 1
const COST_MAX = 1000

const note = (text) => `<p class="muted">${text}</p>`
const failure = (text) => `<p class="error">${text}</p>`

const modelName = (model) => (model ? escapeHtml(model) : 'chưa có model')
// With several models on one agent the harness takes the one whose tier fits the task.
const otherModels = (others = []) => (others.length > 0 ? ` (hoặc ${others.map(escapeHtml).join(', ')} tùy hạng việc)` : '')
const linkText = ({ agent, model, others }) => `${escapeHtml(agent)} · ${modelName(model)}${otherModels(others)}`

const primaryOf = (rows, role) => rows.find((row) => row.role === role)?.chain[0]

export function rolesSummary({ ready, error, missing, rows }) {
  if (!ready || error || missing) return ''
  const short = (role) => modelName(primaryOf(rows, role)?.model?.split('/').at(-1))
  return `code ${short('fix')} · review ${short('grade')}`
}

export function rolesStatusHtml({ ready, error, missing }) {
  if (error) return failure(`Không đọc được bảng phân vai: ${escapeHtml(error)}`)
  if (!ready) return note('Đang đọc bảng phân vai…')
  if (missing) return note('Chưa có bảng phân vai. Chạy /man:worker-setup trong chat để tạo.')
  return ''
}

export function roleBlockHtml({ chain }) {
  const [primary, ...fallback] = chain
  const after = fallback.length > 0 ? `dự phòng: ${fallback.map(linkText).join(' → ')}` : 'không có dự phòng'
  return `<p>${primary ? linkText(primary) : 'chưa có model'}</p><p class="muted role-fallback">${after}</p>`
}

export const roleShellsHtml = () =>
  ROLES.map(
    ({ id, name }) =>
      `<div class="role" data-role="${id}">` +
      `<div class="role-head"><b>${name}</b><button type="button" class="role-change" data-action="change" aria-expanded="false" aria-controls="role-editor-${id}" aria-label="Đổi vai ${name}">Đổi</button></div>` +
      '<div class="role-body"></div>' +
      '<p class="muted role-saved" role="status"></p>' +
      `<div class="role-editor" id="role-editor-${id}" hidden></div>` +
      '</div>'
  ).join('')

export const openEditor = (role, row) => ({
  role,
  agent: row?.chain[0]?.agent ?? null,
  model: null,
  search: '',
  tier: 2,
  costCap: '10',
  agents: null,
  agentsError: null,
  pools: {},
  preview: null,
  saving: false,
  saveError: null
})

const changed = (state, values) => ({ ...state, preview: null, saveError: null, ...values })

export const chooseAgent = (state, agent) => changed(state, { agent, model: null, search: '', tier: 2, costCap: '10' })
export const chooseModel = (state, model) => changed(state, { model })
export const chooseTier = (state, tier) => changed(state, { tier })
export const typeCostCap = (state, costCap) => changed(state, { costCap })
// The search only narrows the list, so it keeps the preview of what is already ticked.
export const typeSearch = (state, search) => ({ ...state, search })

const poolOf = (state) => state.pools[state.agent]
const entryOf = (state) => poolOf(state)?.models?.find((model) => model.id === state.model)
const needsTier = (state) => entryOf(state)?.declared === false
const needsCostCap = (state) => state.agents?.find((agent) => agent.id === state.agent)?.declared === false
const isCostCapValid = ({ costCap }) => Number(costCap) >= COST_MIN && Number(costCap) <= COST_MAX

export function previewInput(state) {
  if (!entryOf(state)) return null
  if (needsCostCap(state) && !isCostCapValid(state)) return null
  return {
    role: state.role,
    agent: state.agent,
    model: state.model,
    ...(needsTier(state) && { tier: state.tier }),
    ...(needsCostCap(state) && { costCap: Number(state.costCap) })
  }
}

export const canSave = ({ preview, saving }) => !saving && Boolean(preview?.chain)

export function matchingModels(models, text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  return models.filter((model) => {
    const haystack = `${model.id} ${model.label ?? ''}`.toLowerCase()
    return !model.declared && words.every((word) => haystack.includes(word))
  })
}

const radioHtml = (name, value, content) =>
  `<label class="choice"><input type="radio" name="${name}" value="${escapeHtml(value)}"><span>${content}</span></label>`

function agentsHtml({ agents, agentsError }) {
  if (agentsError) return failure(escapeHtml(agentsError))
  if (!agents) return note('Đang đọc danh sách agent…')
  return agents
    .map(({ id, name, declared }) =>
      radioHtml('role-agent', id, `${escapeHtml(name || id)}${declared ? '' : ' <small class="muted">chưa khai báo</small>'}`)
    )
    .join('')
}

const modelRadio = ({ id, label }) =>
  radioHtml('role-model', id, `${escapeHtml(id)}${label && label !== id ? ` <small class="muted">${escapeHtml(label)}</small>` : ''}`)

function declaredHtml(state) {
  if (!state.agent) return note('Chọn agent trước.')
  const pool = poolOf(state)
  if (pool?.error) return failure(escapeHtml(pool.error))
  if (!pool?.models) return note('Đang đọc kho model của Orca…')
  return pool.models.filter((model) => model.declared).map(modelRadio).join('')
}

function searchHtml(state) {
  const models = poolOf(state)?.models
  if (!models?.some((model) => !model.declared)) return ''
  const text = `Tìm trong ${models.length} model…`
  return `<input type="search" name="role-search" placeholder="${text}" aria-label="${text}" autocomplete="off" spellcheck="false">`
}

function foundHtml(state) {
  const matches = matchingModels(poolOf(state)?.models ?? [], state.search)
  const shown = matches.slice(0, MATCH_LIMIT)
  const ticked = entryOf(state)
  // The ticked model stays in sight when the search no longer matches it.
  if (ticked && !ticked.declared && !shown.includes(ticked)) shown.unshift(ticked)
  const more = matches.length - MATCH_LIMIT
  const rest = more > 0 ? note(`còn ${more} model khớp, gõ thêm để lọc`) : ''
  const none = state.search.trim() && matches.length === 0 ? note('Không có model nào khớp.') : ''
  return shown.map(modelRadio).join('') + rest + none
}

function extraHtml(state) {
  const tier = needsTier(state)
    ? `<fieldset><legend>Hạng</legend><div class="tiers">${TIERS.map(([value, text]) => radioHtml('role-tier', value, text)).join('')}</div>` +
      `${note('Model mới: worker đầu tiên của mỗi phiên sẽ chạy thử nó trước khi nhận việc.')}</fieldset>`
    : ''
  const cost = needsCostCap(state)
    ? `<fieldset><label class="cost">Trần chi phí (USD) <input type="number" name="role-cost" min="${COST_MIN}" max="${COST_MAX}" step="any"></label></fieldset>`
    : ''
  return tier + cost
}

function previewText({ chain }) {
  const [primary, ...fallback] = chain
  const after = fallback.length > 0 ? ` → dự phòng ${fallback.map(linkText).join(' → ')}` : ', không có dự phòng'
  return `Sau khi lưu: ${linkText(primary)}${after}`
}

function previewHtml(state) {
  const saveError = state.saveError ? failure(escapeHtml(state.saveError)) : ''
  const { preview } = state
  if (needsCostCap(state) && entryOf(state) && !isCostCapValid(state)) {
    return saveError + failure(`Trần chi phí phải từ ${COST_MIN} đến ${COST_MAX} USD.`)
  }
  if (!preview) return saveError + (previewInput(state) ? note('Đang xem trước…') : '')
  return saveError + (preview.error ? failure(escapeHtml(preview.error)) : `<p>${previewText(preview)}</p>`)
}

export const editorParts = (state) => ({
  agents: agentsHtml(state),
  declared: declaredHtml(state),
  search: searchHtml(state),
  found: foundHtml(state),
  extra: extraHtml(state),
  preview: previewHtml(state)
})

export function editorHtml(state) {
  const parts = editorParts(state)
  const part = (name, attributes = '') => `<div data-part="${name}"${attributes}>${parts[name]}</div>`
  return (
    `<fieldset><legend>Agent</legend>${part('agents')}</fieldset>` +
    `<fieldset><legend>Model</legend>${part('declared')}${part('search')}${part('found')}</fieldset>` +
    part('extra') +
    part('preview', ' aria-live="polite"') +
    `<div class="role-buttons"><button type="button" data-action="save" aria-disabled="${!canSave(state)}">Lưu</button>` +
    '<button type="button" data-action="cancel">Hủy</button></div>'
  )
}

export function createRolesEditor({ container, request, onSaved }) {
  let rows = []
  let state = null
  // A new number each time an editor opens, so an answer for a closed one is dropped.
  let session = 0
  let latestPreview = 0
  let savedRole = null

  container.innerHTML = roleShellsHtml()
  const blockOf = (role) => container.querySelector(`[data-role="${role}"]`)
  const buttonOf = (role) => blockOf(role).querySelector('.role-change')
  const editorOf = (role) => blockOf(role).querySelector('.role-editor')

  function renderBlocks() {
    ROLES.forEach(({ id }) => {
      const row = rows.find((entry) => entry.role === id)
      const block = blockOf(id)
      block.hidden = !row
      if (row) setHtml(block.querySelector('.role-body'), roleBlockHtml(row))
      setHtml(block.querySelector('.role-saved'), savedRole === id ? 'Đã lưu. Áp dụng cho worker kế tiếp.' : '')
    })
  }

  // Only the parts that changed are written, and what the person holds is set on the fields, not in the HTML.
  function renderEditor() {
    const editor = editorOf(state.role)
    const focused = editor.contains(document.activeElement) ? document.activeElement : null
    Object.entries(editorParts(state)).forEach(([name, html]) => setHtml(editor.querySelector(`[data-part="${name}"]`), html))
    const ticked = { 'role-agent': state.agent, 'role-model': state.model, 'role-tier': String(state.tier) }
    editor.querySelectorAll('input[type="radio"]').forEach((input) => {
      input.checked = input.value === ticked[input.name]
    })
    const typed = { 'role-search': state.search, 'role-cost': state.costCap }
    Object.entries(typed).forEach(([name, value]) => {
      const input = editor.querySelector(`[name="${name}"]`)
      if (input && input.value !== value && input !== focused) input.value = value
    })
    editor.querySelectorAll('fieldset').forEach((fieldset) => {
      fieldset.disabled = state.saving
    })
    editor.querySelector('[data-action="save"]').setAttribute('aria-disabled', String(!canSave(state)))
    if (focused && !focused.isConnected) {
      editor.querySelector(`[name="${focused.name}"][value="${CSS.escape(focused.value)}"]`)?.focus()
    }
  }

  function close() {
    if (!state) return
    const editor = editorOf(state.role)
    editor.hidden = true
    editor.innerHTML = ''
    buttonOf(state.role).setAttribute('aria-expanded', 'false')
    state = null
    session += 1
  }

  function cancel() {
    const { role } = state
    close()
    buttonOf(role).focus()
  }

  async function loadPreview() {
    const input = previewInput(state)
    const ticket = (latestPreview += 1)
    const opened = session
    if (!input) return
    let preview
    try {
      preview = { input, ...(await request('roles.preview', input)) }
    } catch (error) {
      preview = { input, error: error.message }
    }
    if (ticket !== latestPreview || opened !== session) return
    state = { ...state, preview }
    renderEditor()
  }

  function update(next) {
    state = next
    renderEditor()
  }

  function choose(next) {
    update(next)
    loadPreview()
  }

  async function loadPool(agent) {
    const pool = state.pools[agent]
    if (!agent || (pool && !pool.error)) return
    const opened = session
    update({ ...state, pools: { ...state.pools, [agent]: {} } })
    let answer
    try {
      answer = { models: (await request('roles.models', { agent })).models }
    } catch (error) {
      answer = { error: error.message }
    }
    if (opened !== session) return
    update({ ...state, pools: { ...state.pools, [agent]: answer } })
  }

  async function loadAgents() {
    const opened = session
    let answer
    try {
      answer = { agents: (await request('roles.agents', {})).agents }
    } catch (error) {
      answer = { agentsError: error.message }
    }
    if (opened !== session) return
    update({ ...state, ...answer })
  }

  function open(role) {
    close()
    savedRole = null
    state = openEditor(role, rows.find((row) => row.role === role))
    const editor = editorOf(role)
    editor.innerHTML = editorHtml(state)
    editor.hidden = false
    buttonOf(role).setAttribute('aria-expanded', 'true')
    renderBlocks()
    renderEditor()
    loadAgents()
    loadPool(state.agent)
  }

  async function save() {
    if (!canSave(state)) return
    const opened = session
    const { role, preview } = state
    update({ ...state, saving: true, saveError: null })
    try {
      await request('roles.save', { ...preview.input, revision: preview.revision })
    } catch (error) {
      if (opened !== session) return
      // The config may have changed by now, so what was shown is looked at again.
      update({ ...state, saving: false, saveError: error.message, preview: null })
      loadPreview()
      return
    }
    savedRole = role
    if (opened === session) cancel()
    renderBlocks()
    onSaved()
  }

  container.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]')
    if (!button) return
    const { action } = button.dataset
    if (action === 'save') return save()
    if (state?.saving) return
    const { role } = button.closest('[data-role]').dataset
    if (action === 'cancel' || state?.role === role) return cancel()
    open(role)
  })

  container.addEventListener('change', ({ target }) => {
    if (target.name === 'role-agent') {
      choose(chooseAgent(state, target.value))
      loadPool(target.value)
    }
    if (target.name === 'role-model') choose(chooseModel(state, target.value))
    if (target.name === 'role-tier') choose(chooseTier(state, Number(target.value)))
  })

  container.addEventListener('input', ({ target }) => {
    if (target.name === 'role-search') update(typeSearch(state, target.value))
    if (target.name === 'role-cost' && !state.saving) choose(typeCostCap(state, target.value))
  })

  container.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !state || state.saving) return
    // In a search field with text, Escape clears the text.
    if (event.target.name === 'role-search' && event.target.value) return
    event.preventDefault()
    cancel()
  })

  return {
    update(nextRows) {
      rows = nextRows
      renderBlocks()
    }
  }
}
