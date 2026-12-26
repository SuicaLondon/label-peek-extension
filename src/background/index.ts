import { webext as api, xOrigin } from '../webext'
import { defaults, load, save, whileChangingX, type Label, type Site, type Preferences } from '../settings'
import { DisclosureCache, type Reply } from '../core/cache'
import { within } from '../core/requests'
import { isMessagePath, siteFor } from '../core/sites'
import { groups, Throttled, type Group, type Results } from '../providers/types'
import { provider } from '../providers'

// Content scripts only need their own site's preferences and requested results.
void api.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })
const regular = new DisclosureCache(api.storage.local, api.alarms)
const privateCache = new DisclosureCache()
// Only Safari declares the mobile site. Keep relays restricted to YouTube.
const youtubeOrigins = (api.runtime.getManifest().content_scripts ?? [])
  .flatMap(script => script.matches ?? [])
  .filter(pattern => siteFor(pattern) === 'youtube')
const hasXAccess = () => api.permissions.contains({ origins: [xOrigin] })
const revisions = { youtube: 0, x: 0 }
let clearing = false
let nextRelay = 0
const relays = new Map<number, { tabId: number; allowed: () => Promise<boolean> }>()

type Query = { type: 'check'; id: string; group: Group }
type Lookup = Query & { wanted: Label[] }

// Safari never answers a message whose page was reloaded. Without this, one lost
// lookup would block every later check of the same video.
const waiting = new Map<number, Set<() => void>>()
function untilReload<T>(tabId: number, work: Promise<T>): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const cancel = () => resolve(undefined)
    const cancels = waiting.get(tabId) ?? new Set()
    waiting.set(tabId, cancels.add(cancel))
    work.then(resolve, reject).finally(() => {
      cancels.delete(cancel)
      if (!cancels.size && waiting.get(tabId) === cancels) waiting.delete(tabId)
    })
  })
}
function pageLoaded(tabId: number) {
  const cancels = waiting.get(tabId)
  waiting.delete(tabId)
  cancels?.forEach(cancel => cancel())
}

async function fromTab(tabId: number, query: Lookup, relay?: number): Promise<Results | undefined> {
  // Leaves room for a queued request.
  const reply: Reply | null | undefined = await within(30_000, untilReload(tabId,
    api.tabs.sendMessage(tabId, { ...query, type: 'lookup', relay }, { frameId: 0 }).catch(() => null)))
  if (reply?.pauseUntil) throw new Throttled(reply.pauseUntil)
  return reply?.results
}

async function prepareRelay(tabId: number) {
  // A YouTube tab can predate installation or still be waiting for document_idle.
  // Probe without a video ID. Never send a lookup twice.
  const ready = () => api.tabs.sendMessage(tabId, { type: 'relay-ready' }, { frameId: 0 }).catch(() => undefined)
  const state = await ready()
  if (typeof state === 'boolean') return state
  try {
    await api.scripting.executeScript({ target: { tabId }, files: ['content.js'] })
  } catch {
    return false
  }
  return await ready() === true
}

async function requestFromX(tabId: number, query: Lookup, incognito: boolean, revision: number) {
  // Check again after waiting for another video lookup or a YouTube network slot.
  async function allowed() {
    const [prefs, granted, eligible] = await Promise.all([
      load('x'), hasXAccess(),
      api.tabs.sendMessage(tabId, { type: 'eligible', id: query.id }, { frameId: 0 }).catch(() => false),
    ])
    return revision === revisions.x && eligible === true && granted && prefs.enabled &&
      query.wanted.every(key => prefs.labels.includes(key))
  }

  // Never open a tab for a lookup. Never retry a rejected request via another route.
  const yt = await load('youtube')
  const tabs = yt.enabled && yt.labels.length ? await api.tabs.query({ url: youtubeOrigins }) : []
  const candidates = tabs.filter(tab => tab.id != null && !tab.discarded && tab.incognito === incognito)
  if (!candidates.length) {
    if (await allowed()) return provider.lookup(query.id, query.group, query.wanted)
    return
  }
  candidates.sort((a, b) => Number(b.status === 'complete') - Number(a.status === 'complete'))
  let tab: number | undefined
  for (const candidate of candidates.slice(0, 3)) {
    if (await within(3000, prepareRelay(candidate.id!))) {
      tab = candidate.id
      break
    }
  }
  if (tab == null || !await allowed()) return

  // Keep the source tab and preferences in the background.
  const relay = ++nextRelay
  relays.set(relay, { tabId: tab, allowed })
  try {
    return await fromTab(tab, query, relay)
  } finally {
    relays.delete(relay)
  }
}

async function check(message: Query, sender: chrome.runtime.MessageSender) {
  const tab = sender.tab
  const site = siteFor(sender.url)
  if (clearing || !site || tab?.id == null || typeof tab.incognito !== 'boolean' || sender.frameId !== 0) return
  const revision = revisions[site]
  const { id, group } = message
  if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id) || typeof group !== 'string' || !Object.hasOwn(groups, group)) return
  if (site === 'x' && (isMessagePath(new URL(sender.url!).pathname) || !await hasXAccess())) return
  const prefs = await load(site)
  if (!prefs.enabled || !prefs.labels.some(label => groups[group].includes(label))) return
  const tabId = tab.id
  const cache = tab.incognito ? privateCache : regular
  const reply = await cache.check(id, group, prefs.labels, async wanted => {
    if (clearing || revision !== revisions[site]) return
    const query: Lookup = { type: 'check', id, group, wanted }
    try {
      const results = site === 'youtube'
        ? await fromTab(tabId, query)
        : await requestFromX(tabId, query, tab.incognito, revision)
      if (revision === revisions[site]) return results
    } catch (error) {
      if (revision === revisions[site]) throw error
    }
  })
  if (revision === revisions[site]) return reply
}

async function notify(type: 'clear' | 'settings' | 'revoke', site?: Site) {
  // Once permission is gone, URL filtering cannot find previously injected X tabs.
  // A revoke signal contains no settings or browsing data.
  const url = site === 'x' ? xOrigin : site === 'youtube' ? youtubeOrigins : [...youtubeOrigins, xOrigin]
  const tabs = await api.tabs.query(type === 'revoke' ? {} : { url })
  await Promise.all(tabs.map(tab => {
    if (tab.id == null || tab.discarded) return
    return api.tabs.sendMessage(tab.id, { type, site }, { frameId: 0 }).catch(() => {})
  }))
}

async function clear() {
  if (clearing) return false
  clearing = true
  revisions.x++
  revisions.youtube++
  try {
    await Promise.all([regular.clear(), privateCache.clear(), notify('clear')])
    return true
  } finally {
    clearing = false
  }
}

api.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== api.runtime.id) return
  const site = siteFor(sender.url)
  if (message?.type === 'clear' && sender.url === api.runtime.getURL('index.html')) {
    clear().then(respond, () => respond(false))
  } else if (message?.type === 'authorize' && site === 'youtube' && sender.frameId === 0) {
    const relay = relays.get(message.relay)
    if (!relay || relay.tabId !== sender.tab?.id) return
    relay.allowed().then(respond, () => respond(false))
  } else if (message?.type === 'settings' && site && sender.tab && sender.frameId === 0) {
    if (message.loaded && sender.tab.id != null) pageLoaded(sender.tab.id)
    load(site).then(respond, () => respond(null))
  } else if (message?.type === 'check') {
    check(message, sender).then(respond, () => respond(null))
  } else return
  return true
})

if (api.windows?.onRemoved) {
  api.windows.onRemoved.addListener(async () => {
    if (!(await api.windows.getAll()).some(window => window.incognito)) await privateCache.clear()
  })
} else {
  // Mobile browsers report closed tabs but not closed windows.
  api.tabs.onRemoved.addListener(async closed => {
    if (!(await api.tabs.query({})).some(tab => tab.incognito && tab.id !== closed)) await privateCache.clear()
  })
}

async function syncX() {
  const enabled = await whileChangingX(async () => {
    const granted = await hasXAccess()
    const prefs = await load('x')
    const enabled = prefs.enabled && granted
    if (prefs.enabled && !enabled) await save('x', { ...prefs, enabled: false })
    const id = 'label-peek-x'
    const registered = await api.scripting.getRegisteredContentScripts({ ids: [id] })
    if (!enabled && registered.length) await api.scripting.unregisterContentScripts({ ids: [id] })
    if (enabled && !registered.length) {
      await api.scripting.registerContentScripts([{ id, matches: [xOrigin], js: ['content.js'] }])
    }
    return enabled
  })
  if (!enabled) return
  // Registration affects future navigations. Also activate already open X tabs.
  for (const tab of await api.tabs.query({ url: xOrigin })) {
    if (tab.id != null && !tab.discarded) {
      await api.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }).catch(() => {})
    }
  }
}

api.runtime.onInstalled.addListener(() => void syncX())
api.runtime.onStartup.addListener(() => void syncX())
api.permissions.onRemoved.addListener(removed => {
  if (!removed.origins?.includes(xOrigin)) return
  revisions.x++
  void notify('revoke')
  void syncX()
})
api.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  for (const site of ['youtube', 'x'] as const) {
    if (!changes[site]) continue
    const before = (changes[site].oldValue as Preferences | undefined) ?? defaults(site)
    const after = (changes[site].newValue as Preferences | undefined) ?? defaults(site)
    if (before.enabled !== after.enabled || before.labels.join() !== after.labels.join()) revisions[site]++
    void notify('settings', site)
  }
  if (changes.x && (changes.x.oldValue as Preferences | undefined)?.enabled !== (changes.x.newValue as Preferences | undefined)?.enabled) void syncX()
})
