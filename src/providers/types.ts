import type { Label } from '../settings'

export type Group = 'disclosure' | 'player'
export type Results = Partial<Record<Exclude<Label, 'language'>, boolean>> & { language?: string | false }
export const groups: Record<Group, Label[]> = {
  disclosure: ['ai', 'dubbed', 'camera'],
  player: ['paid', 'language']
}

// An omitted label means the provider could not verify it.
export interface Provider {
  lookup(id: string, group: Group, wanted: Label[]): Promise<Results>
}
export class Throttled extends Error {
  constructor(readonly until = Date.now() + 60_000) { super('YouTube temporarily unavailable') }
}
