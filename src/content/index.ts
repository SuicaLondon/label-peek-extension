import { webext as api } from '../webext'
import { defaults, type Label, type Preferences, type Site } from '../settings'
import { Requests, within } from '../core/requests'
import { groups, Throttled, type Group, type Results } from '../providers/types'
import type { Reply } from '../core/cache'
import { provider } from '../providers'
import { clear, cover, render } from '../ui/badges'
import * as yt from './youtube'
import * as x from './twitter'

const groupNames = Object.keys(groups) as Group[]
type Check = { next: number; expires?: number }

function start(site: Site) {
  const { selector, match } = site === 'x' ? x : yt
  const watched = site === 'x' ? selector : selector + ',' + yt.previews
  let prefs: Preferences = { ...defaults(site), enabled: false }
  const enabled = () => prefs.enabled && prefs.labels.length > 0
  const nearby = new Set<HTMLElement>()
  const cards = new Map<HTMLElement, { id: string; host: HTMLElement }>()
  const videos = new Map<string, { results: Results; checks: Map<Group, Check> }>()
  const cleared = new Set<string>()
  let active = 0
  let frame = 0
  let expiryTimer = 0
  let settingsRevision = 0
  let clearRevision = 0

  function eligible(id: string) {
    if (!enabled() || document.hidden || cleared.has(id)) return false
    for (const [node, card] of cards) {
      if (card.id === id && node.isConnected && nearby.has(node) && match(node)?.id === id) return true
    }
    return false
  }

  if (site === 'youtube') {
    const requests = new Requests(provider)
    api.runtime.onMessage.addListener((message, sender, respond) => {
      if (sender.id !== api.runtime.id) return
      if (message?.type === 'relay-ready') {
        initialSettings.then(() => respond(enabled()))
        return true
      }
      if (message?.type !== 'lookup') return
      const { id, group, relay, wanted } = message
      const generation = clearRevision
      requests.lookup(id, group, async queued => {
        if (relay && queued && !await api.runtime.sendMessage({ type: 'authorize', relay })) return false
        if (!enabled() || generation !== clearRevision) return false
        return Boolean(relay) || (eligible(id) && wanted.every((label: Label) => prefs.labels.includes(label)))
      }, wanted)
        .then(results => respond(results ? { results } : null), error => respond({ results: {}, pauseUntil: error instanceof Throttled ? error.until : undefined }))
      return true
    })
  }

  function schedule() {
    if (!frame && enabled() && !document.hidden) frame = requestAnimationFrame(update)
  }

  // Each frame reconciles only nearby cards. A recycled thumbnail may change
  // URL, host element or surrounding post before an earlier response arrives.
  function update() {
    frame = 0
    const needed = new Set<string>()
    for (const node of nearby) {
      if (!node.isConnected) nearby.delete(node)
      else {
        const card = match(node)
        const old = cards.get(node)
        if (old && (old.id !== card?.id || old.host !== card.host)) {
          clear(old.host)
          cards.delete(node)
        }
        if (card) {
          cards.set(node, card)
          needed.add(card.id)
        }
      }
    }
    for (const [node, card] of cards) {
      if (!nearby.has(node)) {
        clear(card.host)
        cards.delete(node)
      }
    }
    for (const id of videos.keys()) if (!needed.has(id)) videos.delete(id)
    for (const id of cleared) if (!needed.has(id)) cleared.delete(id)
    if (!enabled() || document.hidden) return
    let earliest = Infinity
    for (const id of needed) {
      if (cleared.has(id)) continue
      if (!videos.has(id)) videos.set(id, { results: {}, checks: new Map() })
      const video = videos.get(id)!
      for (const group of groupNames) {
        const check: Check = video.checks.get(group) ?? { next: 0 }
        if (check.expires && check.expires <= Date.now()) {
          for (const key of groups[group]) delete video.results[key]
          delete check.expires
        }
        // Expire confirmed results on time. Retry failures only on a feed update.
        if (check.expires) earliest = Math.min(earliest, check.expires)
        if (check.next > Date.now() || active >= 2) continue
        if (!groups[group].some(key => prefs.labels.includes(key))) continue
        check.next = Infinity
        video.checks.set(group, check)
        active++
        // A lost reply must not hold one of the two slots forever.
        within<Reply | undefined>(45_000, api.runtime.sendMessage({ type: 'check', id, group })).then(reply => {
          if (!reply) return
          Object.assign(video.results, reply.results)
          if (reply.expiresAt) check.expires = reply.expiresAt
          check.next = reply.pauseUntil ?? reply.expiresAt ?? Date.now() + 60_000
        }).catch(() => {}).finally(() => {
          if (check.next === Infinity) check.next = Date.now() + 60_000
          active--
          schedule()
        })
      }
    }
    clearTimeout(expiryTimer)
    if (earliest < Infinity) expiryTimer = window.setTimeout(schedule, earliest - Date.now())
    for (const { id, host } of cards.values()) render(host, prefs, videos.get(id)?.results ?? {})
    if (site === 'youtube') cover(yt.covered([...cards.values()]))
  }

  const viewport = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) nearby.add(target as HTMLElement)
      else nearby.delete(target as HTMLElement)
    }
    schedule()
  }, { rootMargin: '120px 0px' })

  // Previews come and go through classes on themselves or on the element around them.
  const playback = new MutationObserver(schedule)

  function watch(el: HTMLElement) {
    if (el.matches(selector)) return viewport.observe(el)
    for (const target of [el, el.parentElement]) if (target) playback.observe(target, { attributeFilter: ['class'] })
  }

  function scan(node: Node) {
    if (!(node instanceof HTMLElement)) return
    if (node.matches(watched)) watch(node)
    node.querySelectorAll<HTMLElement>(watched).forEach(watch)
  }

  const mutations = new MutationObserver(records => {
    for (const record of records) {
      if ((record.target as Element).closest?.('.lp-badges,.lp-tooltip')) continue
      if (record.type === 'childList') record.addedNodes.forEach(scan)
      if (record.type === 'attributes' && (record.target as Element).matches(selector)) viewport.observe(record.target as Element)
      schedule()
    }
  })

  function apply(next: Preferences) {
    const wasOn = enabled()
    if (prefs.labels.join() !== next.labels.join()) videos.clear()
    prefs = next
    if (!enabled()) {
      mutations.disconnect()
      viewport.disconnect()
      playback.disconnect()
      cancelAnimationFrame(frame)
      clearTimeout(expiryTimer)
      frame = 0
      for (const card of cards.values()) clear(card.host)
      cards.clear()
      nearby.clear()
      videos.clear()
      cleared.clear()
    } else if (!wasOn) {
      const attrs = site === 'x' ? ['href', 'src', 'data-expanded-url', 'aria-label', 'title', 'data-testid'] : ['href']
      mutations.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: attrs, characterData: site === 'x' })
      scan(document.body)
    }
    schedule()
  }

  function loadSettings(loaded = false) {
    const revision = ++settingsRevision
    return api.runtime.sendMessage({ type: 'settings', loaded }).then((next?: Preferences) => {
      if (revision === settingsRevision && next) apply(next)
    }).catch(() => {})
  }

  // Report only the state of the preview nearest the center of the visible X tab.
  // This reads existing checks and never starts a lookup or sends page data.
  function previewStatus() {
    if (!prefs.enabled) return 'reload'
    if (!prefs.labels.length) return 'disabled'
    let closest: HTMLElement | undefined
    let distance = Infinity
    for (const node of nearby) {
      if (!node.isConnected || !x.isPreview(node)) continue
      const box = node.getBoundingClientRect()
      if (!box.width || !box.height || box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) continue
      const offset = Math.abs(box.top + box.height / 2 - innerHeight / 2)
      if (offset < distance) {
        closest = node
        distance = offset
      }
    }
    if (!closest) return 'empty'
    const card = cards.get(closest)
    if (!card) return 'unmatched'
    if (cleared.has(card.id)) return 'cleared'
    const video = videos.get(card.id)
    if (card.host.querySelector(':scope > .lp-badges')) return 'added'
    if (!video) return 'checking'
    for (const group of groupNames) {
      if (!groups[group].some(key => prefs.labels.includes(key))) continue
      const check = video.checks.get(group)
      if (!check || check.next === Infinity) return 'checking'
    }
    return prefs.labels.every(key => video.results[key] === false) ? 'none' : 'unknown'
  }

  api.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== api.runtime.id) return
    if (site === 'x' && message?.type === 'preview-status' && sender.url === api.runtime.getURL('index.html')) {
      respond(previewStatus())
      return
    }
    if (message?.type === 'eligible' && site === 'x') {
      respond(eligible(message.id))
      return
    }
    if (message?.type === 'clear') {
      clearRevision++
      clearTimeout(expiryTimer)
      videos.clear()
      // A mutation caused by removing badges must not immediately refill the cache.
      for (const { id, host } of cards.values()) {
        cleared.add(id)
        clear(host)
      }
    } else if (message?.type === 'settings') {
      if (message.site === site) loadSettings()
    } else if (message?.type === 'revoke') {
      if (site === 'x') {
        settingsRevision++
        apply(defaults('x'))
      }
    } else return
    respond(true)
  })
  document.addEventListener('visibilitychange', schedule)
  window.addEventListener('resize', schedule)
  window.addEventListener('popstate', schedule)
  const initialSettings = loadSettings(true)
}

// A grant may inject into an X tab that already has a registered script.
const isolated = globalThis as typeof globalThis & { labelPeekStarted?: boolean }
if (!isolated.labelPeekStarted) {
  isolated.labelPeekStarted = true
  start(location.hostname === 'x.com' ? 'x' : 'youtube')
}
