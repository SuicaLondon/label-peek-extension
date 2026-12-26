import traditional from './ui/zh-TW.json'
import { webext } from './webext'

export type Site = 'youtube' | 'x'
export type Label = 'ai' | 'paid' | 'dubbed' | 'camera' | 'language'
export interface Preferences {
  enabled: boolean
  labels: Label[]
  order: Label[]
  style: 'icon-text' | 'icon' | 'emoji' | 'text' | 'both'
  position: 'top-left' | 'top-right' | 'bottom-left'
  direction: 'horizontal' | 'vertical'
}

export const zh = /^zh(-|$)/i.test(webext?.i18n?.getUILanguage() ?? globalThis.navigator?.language ?? 'en')
export const labels: Record<Label, {emoji: string; short: string; full: string}> = {
  ai: { emoji: '🤖', short: 'AI', full: 'Made with AI' },
  paid: { emoji: '💰', short: 'Paid', full: 'Includes paid promotion' },
  dubbed: { emoji: '🗣️', short: 'Dubbed', full: 'Auto-dubbed' },
  camera: { emoji: '📷', short: 'Camera', full: 'Captured with a camera' },
  language: { emoji: '', short: '', full: 'Original language' }
}

if (zh) {
  for (const key of Object.keys(labels) as Label[]) Object.assign(labels[key], traditional[key])
}

export function defaults(site: Site): Preferences {
  return {
    enabled: site === 'youtube',
    labels: ['ai', 'paid', 'dubbed', 'language'],
    order: ['ai', 'paid', 'dubbed', 'camera', 'language'],
    style: 'icon-text', position: 'top-left', direction: 'horizontal'
  }
}

export async function load(site: Site): Promise<Preferences> {
  const settings = await webext.storage.local.get(site)
  const saved = settings[site] as Preferences | undefined
  if (!saved) return defaults(site)
  // Add new choices to the list without changing existing opt-ins or order.
  if (!saved.order.includes('language')) saved.order.push('language')
  return saved
}

export function save(site: Site, prefs: Preferences): Promise<void> {
  return webext.storage.local.set({ [site]: prefs })
}

// Removing X access and saving its settings are separate steps. The popup and the
// background take turns, so neither overwrites settings the other is changing.
export async function whileChangingX<T>(work: () => Promise<T>): Promise<T> {
  return await navigator.locks.request('x-settings', work)
}
