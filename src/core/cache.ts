import type { Label } from '../settings'
import { groups, Throttled, type Group, type Results } from '../providers/types'

const minute = 60_000
const day = 1440 * minute
const expiryAlarm = 'expire-cache'
type Value = boolean | string | null
type Field = { value: Value; at: number }
const expires = ({ value, at }: Field) => at + (value === null ? minute : value ? 7 * day : day)
type Entry = Partial<Record<Label, Field>>
type FetchGroup = (missing: Label[]) => Promise<Results | undefined>
type Local = Pick<typeof chrome.storage.local, 'get' | 'set' | 'remove'>
export type Reply = { results: Results; pauseUntil?: number; expiresAt?: number }

// Only return fields requested by the receiving site, even after a partial refresh.
function read(entry: Entry, wanted: Label[]): Reply {
  const reply: Reply = { results: {} }
  for (const label of wanted) {
    const field = entry[label]
    if (!field || expires(field) <= Date.now()) continue
    const { value } = field
    if (value === null) {
      reply.pauseUntil = Math.min(reply.pauseUntil ?? Infinity, expires(field))
      continue
    }
    reply.expiresAt = Math.min(reply.expiresAt ?? Infinity, expires(field))
    if (label === 'language') {
      if (typeof value === 'string' || value === false) reply.results.language = value
    } else if (typeof value === 'boolean') reply.results[label] = value
  }
  return reply
}

// A cache without a storage area is entirely in memory, including rate limits.
export class DisclosureCache {
  private entries = new Map<string, Entry>()
  private pending = new Map<string, Promise<Reply>>()
  private ready: Promise<void>
  private generation = 0
  private pauseUntil = 0
  private nextExpiry = Infinity
  private timer?: ReturnType<typeof setTimeout>

  constructor(private local?: Local, private alarms?: typeof chrome.alarms, private limit = 5000) {
    this.ready = this.restore()
    // Only the persistent cache may schedule a browser wake-up.
    if (local) alarms?.onAlarm.addListener(async alarm => {
      if (alarm.name !== expiryAlarm) return
      await this.ready
      if (this.nextExpiry <= Date.now()) await this.prune()
    })
  }

  private async restore() {
    if (!this.local) return
    const all = await this.local.get(null)
    if (typeof all.pauseUntil === 'number') {
      if (all.pauseUntil > Date.now()) this.pauseUntil = all.pauseUntil
      else await this.local.remove('pauseUntil')
    }
    for (const [key, entry] of Object.entries(all)) {
      if (key.startsWith('video:')) this.entries.set(key, entry as Entry)
    }
    // Suspension can interrupt the expiry timer. Prune again on each startup.
    await this.prune()
  }

  private schedule(at: number) {
    if (at >= this.nextExpiry) return
    clearTimeout(this.timer)
    this.nextExpiry = at
    if (this.local && this.alarms) this.alarms.create(expiryAlarm, { when: at })
    else this.timer = setTimeout(() => void this.prune(), Math.max(0, at - Date.now()))
  }

  private async prune() {
    this.nextExpiry = Infinity
    const stale: string[] = []
    const changed: Record<string, Entry> = {}
    let earliest = Infinity
    for (const [key, entry] of this.entries) {
      let dirty = false
      for (const label of Object.keys(entry) as Label[]) {
        const at = expires(entry[label]!)
        if (at <= Date.now()) {
          delete entry[label]
          dirty = true
        } else earliest = Math.min(earliest, at)
      }
      if (!Object.keys(entry).length) {
        this.entries.delete(key)
        stale.push(key)
      } else if (dirty) changed[key] = entry
    }
    this.schedule(earliest)
    if (this.local) {
      await Promise.all([
        stale.length && this.local.remove(stale),
        Object.keys(changed).length && this.local.set(changed),
      ])
    }
  }

  async clear() {
    await this.ready
    this.generation++
    this.pending.clear()
    this.entries.clear()
    clearTimeout(this.timer)
    this.nextExpiry = Infinity
    if (!this.local) return
    void this.alarms?.clear(expiryAlarm)
    // Enumerate storage on every attempt, including a retry after a failed remove.
    const keys = Object.keys(await this.local.get(null)).filter(key => key.startsWith('video:'))
    if (keys.length) await this.local.remove(keys)
  }

  async check(id: string, group: Group, wanted: Label[], fetchGroup: FetchGroup): Promise<Reply> {
    await this.ready
    const key = 'video:' + id
    const current = this.entries.get(key) ?? {}
    const labels = groups[group].filter(label => wanted.includes(label))
    const missing = labels.filter(label => !current[label] || expires(current[label]) <= Date.now())
    if (!missing.length) return read(current, labels)
    if (this.pauseUntil > Date.now()) return { ...read(current, labels), pauseUntil: this.pauseUntil }

    const request = key + ':' + group
    const running = this.pending.get(request)
    const generation = this.generation
    if (running) {
      // Another site may have asked for a different subset of the same fields.
      await running
      if (generation !== this.generation) return { results: {} }
      return this.check(id, group, wanted, fetchGroup)
    }
    const job = this.refresh(key, labels, missing, fetchGroup, generation)
      .finally(() => { if (generation === this.generation) this.pending.delete(request) })
    this.pending.set(request, job)
    return job
  }

  private async refresh(key: string, labels: Label[], missing: Label[], fetchGroup: FetchGroup, generation: number): Promise<Reply> {
    let fresh: Results | undefined = {}
    try {
      fresh = await fetchGroup(missing)
    } catch (e) {
      if (e instanceof Throttled && e.until > this.pauseUntil) {
        this.pauseUntil = e.until
        await this.local?.set({ pauseUntil: e.until })
      }
    }
    // An opted-out or cancelled lookup must not create even a failed cache entry.
    if (generation !== this.generation) return { results: {} }
    // Keep showing what is already known and let the page ask again later.
    if (!fresh) return { ...read(this.entries.get(key) ?? {}, labels), pauseUntil: Date.now() + minute }

    const at = Date.now()
    const entry = this.entries.get(key) ?? {}
    for (const label of missing) {
      const field = { value: fresh[label] ?? null, at }
      entry[label] = field
      this.schedule(expires(field))
    }

    this.entries.delete(key)
    this.entries.set(key, entry)
    if (this.entries.size > this.limit) {
      const oldest = this.entries.keys().next().value!
      this.entries.delete(oldest)
      void this.local?.remove(oldest)
    }
    await this.local?.set({ [key]: entry })
    if (generation !== this.generation) return { results: {} }
    const reply = read(entry, labels)
    if (this.pauseUntil > at) reply.pauseUntil = this.pauseUntil
    return reply
  }
}
