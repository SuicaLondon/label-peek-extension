import { afterEach, expect, it, vi } from 'vitest'
import { defaults, type Site } from '../src/settings'
import type { Reply } from '../src/core/cache'

const id = 'abcdefghijk'
const event = () => ({ addListener: vi.fn() })

// Use the actual background message handler with a mock browser and no network.
async function background() {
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
    getManifest: () => ({ content_scripts: [{ matches: ['https://www.youtube.com/*'] }] }),
    id: 'label-peek', onMessage: event(), onInstalled: event(), onStartup: event(),
  }
  const onRemoved = event()
  const onChanged = event()
  vi.stubGlobal('chrome', {
    runtime, permissions: { contains, onRemoved: event() },
    tabs: { sendMessage: send, query: async () => [{ id: 1, incognito: false }] },
    windows: { onRemoved, getAll: async () => [] },
    storage: { local, onChanged },
  })
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected fetch') }))
  await import('../src/background')
  const listener = runtime.onMessage.addListener.mock.calls[0][0]
  function check(site: Site, incognito = false, path = '/') {
    const url = (site === 'x' ? 'https://x.com' : 'https://www.youtube.com') + path
    const tab = { id: site === 'x' ? 3 : incognito ? 2 : 1, incognito }
    const sender = { id: runtime.id, tab, frameId: 0, url }
    return new Promise<Reply | undefined>(resolve => listener({ type: 'check', id, group: 'player' }, sender, resolve))
  }
  const closePrivateWindow = () => onRemoved.addListener.mock.calls[0][0]()
  function changeSettings(site: Site, next: Partial<typeof prefs.x>) {
    const oldValue = prefs[site]
    prefs[site] = { ...oldValue, ...next }
    onChanged.addListener.mock.calls[0][0]({ [site]: { oldValue, newValue: prefs[site] } }, 'local')
  }
  function authorize(relay: number) {
    const sender = { id: runtime.id, frameId: 0, url: 'https://www.youtube.com/', tab: { id: 1 } }
    return new Promise<boolean>(resolve => listener({ type: 'authorize', relay }, sender, resolve))
  }
  return { prefs, check, local, send, contains, closePrivateWindow, changeSettings, authorize }
}

afterEach(() => {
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
