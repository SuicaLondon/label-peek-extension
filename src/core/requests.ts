import type { Group, Provider, Results } from '../providers/types'
import { Throttled, groups } from '../providers/types'

// Phones freeze background tabs, and a frozen tab never answers.
export function within<T>(ms: number, work: Promise<T>): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms)
    work.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

// Requests relayed from X share the YouTube tab's two network slots.
export class Requests {
  private active = 0
  private waiters: (() => void)[] = []
  private pauseUntil = 0

  constructor(private provider: Provider) {}

  async lookup(id: string, group: Group, allowed: (queued: boolean) => boolean | Promise<boolean>, wanted = groups[group]): Promise<Results | undefined> {
    const queued = this.active >= 2
    if (queued) await new Promise<void>(resolve => this.waiters.push(resolve))
    else this.active++
    try {
      if (!await allowed(queued)) return
      if (Date.now() < this.pauseUntil) throw new Throttled(this.pauseUntil)
      return await this.provider.lookup(id, group, wanted)
    } catch (e) {
      if (e instanceof Throttled) this.pauseUntil = e.until
      throw e
    } finally {
      const next = this.waiters.shift()
      if (next) next()
      else this.active--
    }
  }
}
