import { afterEach, expect, it, vi } from 'vitest'
import { defaults, type Site } from '../src/settings'
import type { Reply } from '../src/core/cache'

const id = 'abcdefghijk'
const event = () => ({ addListener: vi.fn() })

// Use the actual background message handler with a mock browser and no network.
async function background(mobile = false) {
  vi.resetModules()
  const prefs = { youtube: defaults('youtube'), x: defaults('x') }
  prefs.youtube.labels = ['paid']
  prefs.x.enabled = true
  prefs.x.labels = ['language']
  const local = {
    get: vi.fn(async (key: Site | null) => key ? { [key]: structuredClone(prefs[key]) } : {}),
    set: vi.fn(async (_data: unknown) => {}),
    remove: vi.fn(),
    setAccessLevel: vi.fn(),
  }
  const contains = vi.fn(async () => true)
  const send = vi.fn(async (_tab: number, message: { type: string; relay?: number }): Promise<Reply | boolean | null> =>
    message.type !== 'lookup' ? true : { results: { paid: true } })
  const runtime = {
    getManifest: () => ({ content_scripts: [{ matches: ['https://www.youtube.com/*', ...mobile ? ['https://m.youtube.com/*'] : []] }] }),
    id: 'label-peek', onMessage: event(), onInstalled: event(), onStartup: event(),
  }
  const onRemoved = event()
  const revoked = event()
  const registered = new Set(['label-peek-x'])
  const scripting = {
    getRegisteredContentScripts: vi.fn(async () => [...registered].map(id => ({ id }))),
    unregisterContentScripts: vi.fn(async ({ ids }: { ids: string[] }) => {
      for (const id of ids) if (!registered.delete(id)) throw new Error('Nonexistent script ID')
    }),
  }
  const query = vi.fn(async (_filter: chrome.tabs.QueryInfo): Promise<Partial<chrome.tabs.Tab>[]> => [{ id: 1, incognito: false }])
  const onChanged = event()
  vi.stubGlobal('chrome', {
    runtime, scripting, permissions: { contains, onRemoved: revoked },
    tabs: { sendMessage: send, query, onRemoved: mobile ? onRemoved : event() },
    windows: mobile ? undefined : { onRemoved, getAll: async () => [] },
    storage: { local, onChanged },
  })
  // Queue exclusive work like the browser does.
  let held: Promise<unknown> = Promise.resolve()
  vi.stubGlobal('navigator', { locks: { request: (_name: string, work: () => Promise<unknown>) => {
    const result = held.then(work)
    held = result.catch(() => {})
    return result
  } } })
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected fetch') }))
  await import('../src/background')
  const listener = runtime.onMessage.addListener.mock.calls[0][0]
  function check(site: Site, incognito = false, path = '/') {
    const url = (site === 'x' ? 'https://x.com' : 'https://www.youtube.com') + path
    const tab = { id: site === 'x' ? 3 : incognito ? 2 : 1, incognito }
    const sender = { id: runtime.id, tab, frameId: 0, url }
    return new Promise<Reply | undefined>(resolve => listener({ type: 'check', id, group: 'player' }, sender, resolve))
  }
  function reload(tabId: number) {
    const sender = { id: runtime.id, tab: { id: tabId }, frameId: 0, url: 'https://www.youtube.com/' }
    return new Promise(resolve => listener({ type: 'settings', loaded: true }, sender, resolve))
  }
  const closePrivateWindow = () => onRemoved.addListener.mock.calls[0][0](2)
  function changeSettings(site: Site, next: Partial<typeof prefs.x>) {
    const oldValue = prefs[site]
    prefs[site] = { ...oldValue, ...next }
    onChanged.addListener.mock.calls[0][0]({ [site]: { oldValue, newValue: prefs[site] } }, 'local')
  }
  // Report saved preferences to the listener, as browser storage does.
  local.set.mockImplementation(async data => {
    const { x } = data as { x?: typeof prefs.x }
    if (x) changeSettings('x', x)
  })
  function revokeX() {
    contains.mockResolvedValue(false)
    revoked.addListener.mock.calls[0][0]({ origins: ['https://x.com/*'] })
  }
  function authorize(relay: number) {
    const sender = { id: runtime.id, frameId: 0, url: 'https://www.youtube.com/', tab: { id: 1 } }
    return new Promise<boolean>(resolve => listener({ type: 'authorize', relay }, sender, resolve))
  }
  return { prefs, check, local, send, query, contains, closePrivateWindow, changeSettings, authorize, reload, revokeX, scripting }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('isolates simultaneous private and regular checks and forgets the private result on close', async () => {
  const { check, local, send, closePrivateWindow } = await background()
  expect(local.setAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' })
  send.mockImplementation(async tab => ({ results: { paid: tab === 2 } }))
  const [regular, privateResult] = await Promise.all([check('youtube'), check('youtube', true)])
  expect(regular?.results).toEqual({ paid: false })
  expect(privateResult?.results).toEqual({ paid: true })
  expect(send).toHaveBeenCalledTimes(2)
  expect(local.set).toHaveBeenCalledTimes(1)
  expect(local.set).toHaveBeenCalledWith({ ['video:' + id]: { paid: { value: false, at: expect.any(Number) } } })
  await check('youtube', true)
  expect(send).toHaveBeenCalledTimes(2)
  await closePrivateWindow()
  await check('youtube', true)
  expect(send).toHaveBeenCalledTimes(3)
  expect(local.set).toHaveBeenCalledTimes(1)
})

it('keeps private throttling out of persistent storage and regular lookups', async () => {
  const { check, local, send } = await background()
  send.mockResolvedValueOnce({ results: {}, pauseUntil: Date.now() + 60_000 })
  expect((await check('youtube', true))?.pauseUntil).toBeDefined()
  expect(local.set).not.toHaveBeenCalled()
  expect((await check('youtube'))?.results).toEqual({ paid: true })
})

it.each(['site', 'label', 'permission'])('rechecks X %s before a deferred lookup', async change => {
  const { prefs, check, local, send, contains } = await background()
  let release!: (reply: Reply) => void
  send.mockReturnValueOnce(new Promise<Reply>(resolve => { release = resolve }))
  const paid = check('youtube')
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  const language = check('x')
  await vi.waitFor(() => expect(local.get).toHaveBeenCalledWith('x'))
  if (change === 'site') prefs.x.enabled = false
  if (change === 'label') prefs.x.labels = []
  if (change === 'permission') contains.mockResolvedValue(false)
  release({ results: { paid: true } })
  await Promise.all([paid, language])
  expect(send.mock.calls.filter(([, message]) => message.type === 'lookup')).toHaveLength(1)
  expect(fetch).not.toHaveBeenCalled()
  expect(local.set).toHaveBeenCalledTimes(1)
})

it('rejects message routes in the background independently of the card matcher', async () => {
  const { check, send, local } = await background()
  expect(await check('x', false, '/i%2Fchat/123')).toBeUndefined()
  expect(local.set).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('denies a queued relay when its X preview is no longer eligible', async () => {
  const { check, local, send, authorize } = await background()
  let visible = true
  send.mockImplementation(async (_tab, message) => {
    if (message.type === 'relay-ready') return true
    if (message.type === 'eligible') return visible
    visible = false
    expect(await authorize(message.relay!)).toBe(false)
    return null
  })
  await check('x')
  expect(send.mock.calls.map(([, message]) => message.type)).toEqual(['relay-ready', 'eligible', 'lookup', 'eligible'])
  expect(local.set).not.toHaveBeenCalled()
})

it('drops a late X response before saving the ID when a label is turned off', async () => {
  const { check, local, send, changeSettings } = await background()
  send.mockImplementation(async (_tab, message) => {
    if (message.type !== 'lookup') return true
    changeSettings('x', { labels: [] })
    return { results: { language: 'fr' } }
  })
  expect(await check('x')).toBeUndefined()
  expect(local.set).not.toHaveBeenCalled()
})

it('keeps a valid result during a display-only preference change', async () => {
  const { check, send, changeSettings } = await background()
  send.mockImplementationOnce(async () => {
    changeSettings('youtube', { style: 'text' })
    return { results: { paid: true } }
  })
  expect((await check('youtube'))?.results).toEqual({ paid: true })
})

it('forgets private results when the last private tab closes on a phone', async () => {
  const { check, send, query, closePrivateWindow } = await background(true)
  await check('youtube', true)
  query.mockResolvedValueOnce([{ id: 2, incognito: true }, { id: 5, incognito: true }])
  await closePrivateWindow()
  await check('youtube', true)
  expect(send).toHaveBeenCalledTimes(1)
  query.mockResolvedValueOnce([{ id: 2, incognito: true }])
  await closePrivateWindow()
  await check('youtube', true)
  expect(send).toHaveBeenCalledTimes(2)
})

it('skips a frozen YouTube tab and relays an X lookup through the next one', async () => {
  vi.useFakeTimers()
  const { check, send, query } = await background(true)
  query.mockResolvedValue([{ id: 7, incognito: false }, { id: 8, incognito: false }])
  send.mockImplementation((tab, message) => tab === 7 ? new Promise(() => {})
    : Promise.resolve(message.type === 'lookup' ? { results: { language: 'fr' } } : true))
  const reply = check('x')
  await vi.advanceTimersByTimeAsync(3000)
  expect((await reply)?.results).toEqual({ language: 'fr' })
  expect(query).toHaveBeenCalledWith({ url: ['https://www.youtube.com/*', 'https://m.youtube.com/*'] })
  expect(send.mock.calls.filter(([, message]) => message.type === 'lookup').map(([tab]) => tab)).toEqual([8])
  expect(fetch).not.toHaveBeenCalled()
})

it('gives up when a YouTube tab freezes during an X lookup and revokes its authorization', async () => {
  vi.useFakeTimers()
  const { check, send, authorize } = await background(true)
  let relay = 0
  send.mockImplementation((_tab, message) => {
    if (message.type !== 'lookup') return Promise.resolve(true)
    relay = message.relay!
    return new Promise(() => {})
  })
  const reply = check('x')
  await vi.advanceTimersByTimeAsync(30_000)
  expect((await reply)?.results).toEqual({})
  void authorize(relay).then(() => { throw new Error('Expired relay was authorized') })
  await vi.advanceTimersByTimeAsync(0)
  expect(send.mock.calls.filter(([, message]) => message.type === 'eligible')).toHaveLength(1)
})

it('checks a video again when the page reloads during a lookup', async () => {
  const { check, send, reload } = await background()
  send.mockReturnValueOnce(new Promise(() => {}))
  const lost = check('youtube')
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  await reload(1)
  expect((await check('youtube'))?.results).toEqual({ paid: true })
  expect((await lost)?.results).toEqual({})
})

it('turns X off once when its access is removed in the browser', async () => {
  const { prefs, scripting, revokeX } = await background()
  revokeX()
  await vi.waitFor(() => expect(scripting.getRegisteredContentScripts).toHaveBeenCalledTimes(2))
  expect(prefs.x.enabled).toBe(false)
  expect(prefs.x.labels).toEqual(['language'])
  expect(scripting.unregisterContentScripts).toHaveBeenCalledTimes(1)
})

it('keeps the settings saved by a reset that also removes X access', async () => {
  const { prefs, scripting, revokeX } = await background()
  prefs.x.style = 'text'
  const { save, whileChangingX } = await import('../src/settings')
  // The popup removes access first and saves a moment later.
  await whileChangingX(async () => {
    revokeX()
    await new Promise(resolve => setTimeout(resolve, 20))
    await save('x', defaults('x'))
  })
  await vi.waitFor(() => expect(scripting.getRegisteredContentScripts).toHaveBeenCalledTimes(2))
  expect(prefs.x).toEqual(defaults('x'))
  expect(scripting.unregisterContentScripts).toHaveBeenCalledTimes(1)
})
