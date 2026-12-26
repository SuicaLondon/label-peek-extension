import { defaults, labels, load, save, whileChangingX, zh, type Label, type Preferences, type Site } from '../settings'
import { render } from '../ui/badges'
import { labelIcon } from '../ui/icons'
import { clearCache, setXAccess } from './actions'
import { webext, xOrigin } from '../webext'
import translations from './zh-TW.json'

const t = (key: keyof typeof translations, value = '') => (zh ? translations[key] : key).replace('%s', value)
const get = (selector: string) => document.querySelector<HTMLElement>(selector)!
const main = get('main')
const enabled = get('#enabled') as HTMLInputElement
const style = get('#style') as HTMLSelectElement
const list = get('#labels')
const notice = get('#notice')
const tabs = [get('#youtube'), get('#x')]
const prefs = { youtube: defaults('youtube'), x: defaults('x') }
let site: Site = 'youtube'
let messageTimer: number
let previewTimer: number

const touch = navigator.maxTouchPoints > 0
document.body.classList.toggle('touch', touch)
document.documentElement.lang = zh ? 'zh-Hant' : 'en'
get('#version').textContent = webext.runtime.getManifest().version
get('[role=tablist]').ariaLabel = t('Site')
get('#preview').ariaLabel = t('Badge preview')
list.ariaLabel = t('Labels')
get('#reset span').textContent = t('Reset to defaults')
get('#clear span').textContent = t('Clear cache')
get('#clear').title = t('Clear cached results for both sites')

function notify(message: string) {
  const status = get('#status')
  status.textContent = message
  clearTimeout(messageTimer)
  messageTimer = window.setTimeout(() => { status.textContent = '' }, 2400)
}

const previewMessages = {
  reload: t('Reload X to connect Label Peek.'),
  disabled: t('Select a label below to check previews.'),
  empty: t('No visible link preview found.'),
  unmatched: t('Could not match the preview to one YouTube video.'),
  cleared: t('Cache cleared. Reload X to check again.'),
  checking: t('Checking the preview with YouTube…'),
  added: t('Labels added to the preview.'),
  none: t('No selected labels on this video.'),
  unknown: t('Check incomplete. Wait a minute, then reload X.'),
}

async function showPreviewStatus(current: Preferences) {
  const [tab] = await webext.tabs.query({ active: true, currentWindow: true, url: xOrigin })
  if (tab?.id == null) return
  const status = await webext.tabs.sendMessage(tab.id, { type: 'preview-status' }, { frameId: 0 }).catch(() => 'reload')
  if (site !== 'x' || prefs.x !== current) return
  const key = Object.hasOwn(previewMessages, status) ? status as keyof typeof previewMessages : 'reload'
  notice.textContent = previewMessages[key] + ' ' + t('Scrolling can send video IDs to YouTube.')
  if (key === 'checking') previewTimer = window.setTimeout(() => showPreviewStatus(current).catch(() => {}), 800)
}

function refresh() {
  const current = prefs[site]
  for (const tab of tabs) {
    tab.ariaSelected = String(tab.id === site)
    tab.tabIndex = tab.id === site ? 0 : -1
  }
  get('#preferences').setAttribute('aria-labelledby', site)
  const name = site === 'x' ? 'X' : 'YouTube'
  get('#site-title').textContent = t('Show labels on %s', name)
  get('#reset').title = t('Reset %s settings', name)
  enabled.checked = current.enabled
  clearTimeout(previewTimer)
  notice.hidden = site !== 'x'
  notice.textContent = current.enabled
    ? t('Scrolling can send video IDs to YouTube. Keep a YouTube tab open for more reliable labels.')
    : t('Scrolling past a preview on X can send its video ID to YouTube, even if you never open it.')
  if (site === 'x' && current.enabled) {
    previewTimer = window.setTimeout(() => showPreviewStatus(current).catch(() => {}), 250)
  }
  enabled.setAttribute('aria-describedby', site === 'x' ? 'notice' : '')

  current.order.forEach((id, index) => {
    const row = get(`#labels li[data-label="${id}"]`)
    if (list.children[index] !== row) list.insertBefore(row, list.children[index] ?? null)
    row.querySelector('input')!.checked = current.labels.includes(id)
    row.querySelectorAll('button').forEach((button, i) => {
      button.disabled = i === 0 ? index === 0 : index === current.order.length - 1
    })
  })
  style.value = current.style
  for (const key of ['position', 'direction'] as const) {
    const selected = get(`input[name="${key}"][value="${current[key]}"]`) as HTMLInputElement
    selected.checked = true
  }
  render(get('#preview'), { ...current, enabled: true }, {
    ai: true, paid: true, dubbed: true, camera: true, language: 'en-US'
  })
}

async function update(changes: Partial<Preferences>, reset = false) {
  const target = site
  const previous = prefs[target]
  const next = { ...previous, ...changes }
  const needsAccess = target === 'x' && (reset || next.enabled !== previous.enabled)
  try {
    if (needsAccess) {
      main.inert = true
      // Browsers only show the access prompt directly after a click, so ask before waiting.
      if (!await setXAccess(next.enabled)) {
        refresh()
        notify(t('X access was not changed.'))
        return
      }
    }
    prefs[target] = next
    refresh()
    // Only the popup saves YouTube settings, so they never have to wait.
    if (target === 'youtube') await save(target, next)
    else {
      const saved = await whileChangingX(async () => {
        const merged = { ...await load(target), ...changes }
        await save(target, merged)
        return merged
      })
      // Show what was saved, unless a newer edit is still waiting.
      if (prefs[target] === next) {
        prefs[target] = saved
        refresh()
      }
    }
    if (reset) notify(t('Defaults restored'))
  } catch {
    if (prefs[target] === next) prefs[target] = previous
    refresh()
    notify(t('Could not save changes.'))
  } finally {
    if (needsAccess) main.inert = false
  }
}

for (const tab of tabs) {
  tab.onclick = () => {
    site = tab.id as Site
    refresh()
  }
  tab.onkeydown = event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[1] : tabs[1 - tabs.indexOf(tab)]
    next.focus()
    next.click()
  }
}
enabled.onchange = () => update({ enabled: enabled.checked })
get('#reset').onclick = () => update(defaults(site), true)
get('#clear').onclick = async () => {
  try {
    await clearCache()
    refresh()
    notify(t('Cache cleared for both sites'))
  } catch {
    notify(t('Could not clear cache.'))
  }
}

function move(id: Label, to: number) {
  const order = [...prefs[site].order]
  const from = order.indexOf(id)
  if (from === to || to < 0 || to >= order.length) return
  order.splice(from, 1)
  order.splice(to, 0, id)
  void update({ order })
}

let dragged: Label | undefined
for (const id of prefs.youtube.order) {
  const row = document.createElement('li')
  row.draggable = !touch
  row.dataset.label = id
  row.innerHTML = `
    <span class="grip" aria-hidden="true" title="${t('Drag to reorder')}"></span>
    <label for="${id}">${labels[id].full}</label>
    <div class="moves">
      <button><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 12 5-5 5 5"/></svg></button>
      <button><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 8 5 5 5-5"/></svg></button>
    </div>
    <input type="checkbox" id="${id}">`
  row.querySelector('label')!.prepend(labelIcon(id))
  list.append(row)
  const toggle = row.querySelector('input')!
  toggle.onchange = () => {
    const selected = prefs[site].labels.filter(label => label !== id)
    if (toggle.checked) selected.push(id)
    void update({ labels: selected })
  }
  row.querySelectorAll('button').forEach((button, i) => {
    const name = labels[id].full
    button.title = i ? t('Move %s down', name) : t('Move %s up', name)
    button.ariaLabel = button.title
    button.onclick = () => {
      move(id, prefs[site].order.indexOf(id) + (i ? 1 : -1))
      if (button.disabled) toggle.focus()
      else button.focus()
    }
  })
  row.ondragstart = event => {
    dragged = id
    event.dataTransfer!.setData('text/plain', id)
    event.dataTransfer!.effectAllowed = 'move'
    row.classList.add('dragging')
  }
  row.ondragover = event => {
    if (!dragged || id === dragged) return
    event.preventDefault()
    const order = prefs[site].order
    row.dataset.drop = order.indexOf(dragged) < order.indexOf(id) ? 'after' : 'before'
  }
  row.ondragleave = () => { delete row.dataset.drop }
  row.ondrop = event => {
    event.preventDefault()
    if (dragged) move(dragged, prefs[site].order.indexOf(id))
  }
  row.ondragend = () => {
    dragged = undefined
    row.classList.remove('dragging')
    list.querySelectorAll('li').forEach(item => { delete item.dataset.drop })
  }
}

get('#style-title').textContent = t('Style')
style.add(new Option(t('Icon + text'), 'icon-text'))
style.add(new Option(t('Icons'), 'icon'))
style.add(new Option(t('Text'), 'text'))
style.add(new Option(t('Emoji'), 'emoji'))
style.add(new Option(t('Emoji + text'), 'both'))
style.onchange = () => update({ style: style.value as Preferences['style'] })

const diagrams = {
  'top-left': '<rect x="1.5" y="3.5" width="19" height="13" rx="2.5"/><path d="M5 7h5"/>',
  'top-right': '<rect x="1.5" y="3.5" width="19" height="13" rx="2.5"/><path d="M12 7h5"/>',
  'bottom-left': '<rect x="1.5" y="3.5" width="19" height="13" rx="2.5"/><path d="M5 13h5"/>',
  horizontal: '<path d="M4 10h.1M11 10h.1M18 10h.1"/>',
  vertical: '<path d="M11 3.5h.1M11 10h.1M11 16.5h.1"/>'
}

function options<K extends 'position' | 'direction'>(
  key: K, title: string, choices: [Preferences[K], string][]
) {
  const group = document.createElement('div')
  group.className = 'option'
  group.innerHTML = `<span id="${key}-title">${title}</span>
    <div class="segments" role="radiogroup" aria-labelledby="${key}-title"></div>`
  for (const [value, text] of choices) {
    const label = document.createElement('label')
    label.title = text
    label.innerHTML = `<input type="radio" name="${key}" value="${value}"><span><svg class="line" viewBox="0 0 22 20" aria-hidden="true">${diagrams[value]}</svg></span>`
    label.querySelector('input')!.ariaLabel = text
    label.querySelector('input')!.onchange = () => update({ [key]: value })
    group.lastElementChild!.append(label)
  }
  get('#layout').append(group)
}

options('position', t('Position'), [
  ['top-left', t('Top left')], ['top-right', t('Top right')], ['bottom-left', t('Bottom left')]
])
options('direction', t('Direction'), [
  ['horizontal', t('Horizontal')], ['vertical', t('Vertical')]
])

Promise.all([load('youtube'), load('x')]).then(([youtube, x]) => {
  Object.assign(prefs, { youtube, x })
  refresh()
  main.inert = false
}).catch(() => {
  get('#status').textContent = t('Could not load settings. Reopen Label Peek.')
})
