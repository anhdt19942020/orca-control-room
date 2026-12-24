// The tabs of the panel. The tab in use is remembered.

// → the tab that the key moves to, or null when the key is not one of the tab keys.
export function nextTab(ids, current, key) {
  const at = ids.indexOf(current)
  const places = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: ids.length - 1 }
  if (!Object.hasOwn(places, key)) return null
  return ids[(places[key] + ids.length) % ids.length]
}

export function createTabs({ list, storage, key }) {
  const tabs = [...list.querySelectorAll('[role="tab"]')]
  const ids = tabs.map((tab) => tab.id)
  let picked = false

  function show(id) {
    tabs.forEach((tab) => {
      const selected = tab.id === id
      tab.setAttribute('aria-selected', String(selected))
      tab.tabIndex = selected ? 0 : -1
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected
    })
  }

  async function choose(id) {
    picked = true
    show(id)
    try {
      await storage.set(key, id)
    } catch (error) {
      console.warn('Panel tab not saved:', error.message)
    }
  }

  // A storage that fails only means that the panel starts on the first tab.
  async function restore() {
    try {
      const answer = await storage.get(key)
      const saved = answer?.value ?? answer
      // A tab chosen while the storage was answering wins over the remembered one.
      if (!picked && ids.includes(saved)) show(saved)
    } catch (error) {
      console.warn('Panel tab not read:', error.message)
    }
  }

  list.addEventListener('click', (event) => {
    const tab = event.target.closest('[role="tab"]')
    if (tab) choose(tab.id)
  })

  list.addEventListener('keydown', (event) => {
    const id = nextTab(ids, event.target.id, event.key)
    if (!id) return
    event.preventDefault()
    choose(id)
    document.getElementById(id).focus()
  })

  show(ids[0])
  restore()
}
