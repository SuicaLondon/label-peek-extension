import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DisclosureCache } from '../src/core/cache'
import { Requests } from '../src/core/requests'
import { Throttled, type Results } from '../src/providers/types'
import { defaults } from '../src/settings'

const minute = 60_000
const day = 24 * 60 * minute

// Browser storage copies values. A reference-sharing stub can hide persistence bugs.
function storage() {
  const data: Record<string, unknown> = { youtube: defaults('youtube'), x: defaults('x') }
  const local = {
    async get() { return structuredClone(data) },
    async set(values: Record<string, unknown>) { Object.assign(data, structuredClone(values)) },
    async remove(keys: string | string[]) {
      for (const key of [keys].flat()) delete data[key]
    }
  } as NonNullable<ConstructorParameters<typeof DisclosureCache>[0]>
  return { data, local }
}

function pending() {
  let finish!: (value: Results) => void
  const result = new Promise<Results>(resolve => { finish = resolve })
  return { result, finish }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(0)
})

afterEach(() => { vi.useRealTimers() })

describe('DisclosureCache', () => {
  it('keeps known labels when a lookup for an added label gets no answer', async () => {
    const cache = new DisclosureCache(storage().local)
    await cache.check('one', 'disclosure', ['ai'], async () => ({ ai: true }))
    const reply = await cache.check('one', 'disclosure', ['ai', 'camera'], async () => undefined)
    expect(reply.results).toEqual({ ai: true })
    expect(reply.pauseUntil).toBe(minute)
  })

  it('joins in-flight checks by video and source across different site preferences', async () => {
    const { local } = storage()
    const cache = new DisclosureCache(local)
    const job = pending()
    const fetch = vi.fn(() => job.result)
    const first = cache.check('one', 'disclosure', ['ai', 'dubbed'], fetch)
    const second = cache.check('one', 'disclosure', ['dubbed'], fetch)
    const paid = await cache.check('one', 'player', ['paid'], async () => ({ paid: true }))
    expect(paid.results).toEqual({ paid: true })
    expect(fetch).toHaveBeenCalledTimes(1)
    job.finish({ ai: true, dubbed: false })
    expect((await first).results.ai).toBe(true)
    expect((await second).results).toEqual({ dubbed: false })

    const restored = new DisclosureCache(local)
    expect((await restored.check('one', 'disclosure', ['ai'], fetch)).results).toEqual({ ai: true })
    expect((await restored.check('one', 'player', ['paid'], fetch)).results).toEqual({ paid: true })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('skips a disabled group without creating a negative result', async () => {
    const cache = new DisclosureCache(storage().local)
    const fetch = vi.fn(async () => ({ paid: true }))
    expect((await cache.check('one', 'player', ['ai'], fetch)).results).toEqual({})
    expect(fetch).not.toHaveBeenCalled()
    expect((await cache.check('one', 'player', ['paid'], fetch)).results.paid).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('returns only requested fields on a partial refresh and on a cache hit', async () => {
    const { local } = storage()
    const cache = new DisclosureCache(local)
    await cache.check('one', 'player', ['language'], async () => ({ language: 'pt-BR' }))
    const paid = vi.fn(async () => ({ paid: true, language: 'en' }))
    for (let i = 0; i < 2; i++) {
      const reply = await cache.check('one', 'player', ['paid'], paid)
      expect(reply.results).toEqual({ paid: true })
      expect(reply.expiresAt).toBe(7 * day)
    }
    expect(paid).toHaveBeenCalledTimes(1)
    expect((await cache.check('one', 'player', ['language'], paid)).results).toEqual({ language: 'pt-BR' })
  })

  it('drops expired fields alongside fresh ones on startup and when the timer fires', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(day)
    const { local, data } = storage()
    const ai = { value: true, at: 0 }
    data['video:one'] = { ai, dubbed: { value: false, at: 0 }, paid: { value: null, at: 0 } }
    const cache = new DisclosureCache(local)
    await cache.check('one', 'disclosure', ['ai'], vi.fn())
    expect(data['video:one']).toEqual({ ai })
    await vi.advanceTimersByTimeAsync(6 * day)
    expect(data).not.toHaveProperty('video:one')
  })

  it('retries a failed deletion even after the in-memory entry was removed', async () => {
    const { local, data } = storage()
    const cache = new DisclosureCache(local)
    await cache.check('one', 'player', ['paid'], async () => ({ paid: true }))
    const remove = vi.spyOn(local, 'remove').mockRejectedValueOnce(new Error('Storage unavailable'))
    await expect(cache.clear()).rejects.toThrow('Storage unavailable')
    expect(data).toHaveProperty('video:one')
    await cache.clear()
    expect(remove).toHaveBeenCalledTimes(2)
    expect(data).not.toHaveProperty('video:one')
  })

  it('leaves no video key behind when a check was cancelled', async () => {
    const { local, data } = storage()
    const cache = new DisclosureCache(local)
    await cache.check('one', 'player', ['paid'], async () => undefined)
    expect(data).not.toHaveProperty('video:one')
  })

  it('expires each label separately and keeps a positive when a partial refresh fails', async () => {
    const cache = new DisclosureCache(storage().local)
    const fetch = vi.fn<() => Promise<Results>>()
      .mockResolvedValueOnce({ ai: true, dubbed: false })
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ dubbed: true })
      .mockResolvedValueOnce({ ai: false })
    const both = () => cache.check('one', 'disclosure', ['ai', 'dubbed'], fetch)
    const ai = () => cache.check('one', 'disclosure', ['ai'], fetch)
    await both()
    vi.setSystemTime(day - 1)
    expect((await both()).results).toEqual({ ai: true, dubbed: false })
    vi.setSystemTime(day)
    expect((await both()).results).toEqual({ ai: true })
    vi.setSystemTime(day + minute - 1)
    expect((await both()).results).toEqual({ ai: true })
    expect(fetch).toHaveBeenCalledTimes(2)
    vi.setSystemTime(day + minute)
    expect((await both()).results).toEqual({ ai: true, dubbed: true })
    vi.setSystemTime(7 * day - 1)
    expect((await ai()).results.ai).toBe(true)
    vi.setSystemTime(7 * day)
    expect((await ai()).results.ai).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it('retries an omitted label after a minute without losing a confirmed label', async () => {
    const cache = new DisclosureCache(storage().local)
    const fetch = vi.fn<() => Promise<Results>>()
      .mockResolvedValueOnce({ ai: true })
      .mockResolvedValueOnce({ camera: true })
    const check = () => cache.check('one', 'disclosure', ['ai', 'camera'], fetch)
    await check()
    vi.setSystemTime(minute - 1)
    expect((await check()).results).toEqual({ ai: true })
    expect(fetch).toHaveBeenCalledTimes(1)
    vi.setSystemTime(minute)
    expect((await check()).results).toEqual({ ai: true, camera: true })
  })

  it('limits stored video IDs, restores only fresh entries and preserves site preferences', async () => {
    const { local, data } = storage()
    const cache = new DisclosureCache(local, undefined, 2)
    for (const id of ['one', 'two', 'three']) {
      await cache.check(id, 'player', ['paid'], async () => ({ paid: id === 'three' }))
    }
    expect(Object.keys(data).sort()).toEqual(['video:three', 'video:two', 'x', 'youtube'])
    vi.setSystemTime(day)
    const restored = new DisclosureCache(local, undefined, 2)
    await restored.check('three', 'player', ['paid'], vi.fn())
    expect(Object.keys(data).sort()).toEqual(['video:three', 'x', 'youtube'])
    await restored.clear()
    expect(data).toEqual({ youtube: defaults('youtube'), x: defaults('x') })
  })

  it('wakes once for the earliest expiry without writing any IDs into the alarm', async () => {
    const { local, data } = storage()
    const onAlarm = { addListener: vi.fn() }
    const create = vi.fn()
    const clear = vi.fn()
    const cache = new DisclosureCache(local, { create, clear, onAlarm } as unknown as typeof chrome.alarms)
    await cache.check('one', 'player', ['paid', 'language'], async () => ({ paid: false, language: 'en' }))
    expect(create.mock.calls).toEqual([['expire-cache', { when: day }]])
    vi.setSystemTime(day)
    await onAlarm.addListener.mock.calls[0][0]({ name: 'expire-cache' })
    expect(data['video:one']).toEqual({ language: { value: 'en', at: 0 } })
    expect(create).toHaveBeenLastCalledWith('expire-cache', { when: 7 * day })
    await cache.clear()
    expect(clear).toHaveBeenCalledWith('expire-cache')
  })

  it('does not let an old response repopulate a cleared cache or displace a new check', async () => {
    const { local, data } = storage()
    const cache = new DisclosureCache(local)
    const old = pending()
    const next = pending()
    const stale = cache.check('one', 'disclosure', ['ai'], () => old.result)
    await cache.clear()
    const fetch = vi.fn(() => next.result)
    const fresh = cache.check('one', 'disclosure', ['ai'], fetch)
    old.finish({ ai: true })
    expect((await stale).results).toEqual({})
    expect(data['video:one']).toBeUndefined()
    const duplicate = cache.check('one', 'disclosure', ['ai'], fetch)
    next.finish({ ai: false })
    expect((await fresh).results.ai).toBe(false)
    expect((await duplicate).results.ai).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('pauses misses across sources for one minute while serving fresh results', async () => {
    const { local } = storage()
    const cache = new DisclosureCache(local)
    const fetch = vi.fn(async () => ({ ai: true }))
    await cache.check('one', 'disclosure', ['ai'], fetch)
    const failed = await cache.check('one', 'player', ['paid'], async () => { throw new Throttled() })
    expect(failed.pauseUntil).toBe(minute)
    vi.setSystemTime(minute - 1)
    expect((await cache.check('one', 'disclosure', ['ai'], fetch)).results.ai).toBe(true)
    const resumed = new DisclosureCache(local)
    expect(await resumed.check('two', 'disclosure', ['ai'], fetch)).toEqual({ results: {}, pauseUntil: minute })
    expect(fetch).toHaveBeenCalledTimes(1)
    vi.setSystemTime(minute)
    expect((await cache.check('two', 'disclosure', ['ai'], fetch)).results.ai).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

describe('Requests', () => {
  it('shares two slots and rechecks whether a queued lookup is still allowed', async () => {
    const job = pending()
    const lookup = vi.fn(() => job.result)
    const requests = new Requests({ lookup })
    let enabled = true
    const first = requests.lookup('one', 'disclosure', () => true)
    const second = requests.lookup('two', 'player', () => true)
    const revoked = requests.lookup('three', 'player', () => enabled)
    const fourth = requests.lookup('four', 'disclosure', () => true)
    await Promise.resolve()
    expect(lookup).toHaveBeenCalledTimes(2)
    enabled = false
    job.finish({ ai: true })
    await Promise.all([first, second])
    expect(await revoked).toBeUndefined()
    expect(await fourth).toEqual({ ai: true })
    expect(lookup).toHaveBeenCalledTimes(3)
  })

  it('releases a slot on throttling and allows requests after a minute', async () => {
    const lookup = vi.fn().mockRejectedValueOnce(new Throttled()).mockResolvedValue({ paid: true })
    const requests = new Requests({ lookup })
    const check = () => requests.lookup('one', 'player', () => true)
    await expect(check()).rejects.toBeInstanceOf(Throttled)
    vi.setSystemTime(minute - 1)
    await expect(check()).rejects.toBeInstanceOf(Throttled)
    expect(lookup).toHaveBeenCalledTimes(1)
    vi.setSystemTime(minute)
    expect(await check()).toEqual({ paid: true })
  })
})

it('caches language across restarts, only fetching missing player fields', async () => {
  const { local } = storage()
  const first = new DisclosureCache(local)
  const language = vi.fn(async () => ({ language: 'ja' }))
  await first.check('one', 'player', ['language'], language)
  expect(language).toHaveBeenCalledWith(['language'])
  const restored = new DisclosureCache(local)
  const paid = vi.fn(async () => ({ paid: false }))
  expect((await restored.check('one', 'player', ['paid', 'language'], paid)).results)
    .toEqual({ paid: false, language: 'ja' })
  expect(paid).toHaveBeenCalledWith(['paid'])
  vi.setSystemTime(day)
  await restored.check('one', 'player', ['language'], language)
  expect(language).toHaveBeenCalledTimes(1)
  vi.setSystemTime(7 * day)
  await restored.check('one', 'player', ['language'], language)
  expect(language).toHaveBeenCalledTimes(2)
})

it('shares overlapping player lookups without treating an unrequested language as absent', async () => {
  const cache = new DisclosureCache(storage().local)
  const job = pending()
  const first = cache.check('one', 'player', ['paid'], () => job.result)
  const fetch = vi.fn(async () => ({ language: 'zh-Hant' }))
  const second = cache.check('one', 'player', ['paid', 'language'], fetch)
  job.finish({ paid: true })
  expect((await first).results).toEqual({ paid: true })
  expect((await second).results).toEqual({ paid: true, language: 'zh-Hant' })
  expect(fetch).toHaveBeenCalledWith(['language'])
})
