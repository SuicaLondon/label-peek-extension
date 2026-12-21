import type { Site } from '../settings'

export function isMessagePath(path: string) {
  try {
    const normalized = decodeURIComponent(path).replace(/[/\\]+/g, '/')
    return /^\/(?:i\/)?(?:messages?|chat|dm|direct_messages)(?:\/|$)/i.test(normalized)
  } catch {
    return true
  }
}

export function siteFor(url?: string): Site | undefined {
  if (!url) return
  const { origin } = new URL(url)
  if (origin === 'https://www.youtube.com' || origin === 'https://m.youtube.com') return 'youtube'
  if (origin === 'https://x.com') return 'x'
}
