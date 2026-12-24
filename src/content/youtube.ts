export const selector = [
  'a#thumbnail', 'a.ytLockupViewModelContentImage',
  'a.yt-lockup-view-model__content-image', 'a.yt-lockup-view-model-wiz__content-image',
  'a.shortsLockupViewModelHostEndpoint:not(.shortsLockupViewModelHostOutsideMetadataEndpoint)', 'a.reel-item-endpoint',
  'ytd-playlist-panel-video-renderer a#wc-endpoint',
  // m.youtube.com
  'a.media-item-thumbnail-container', 'a.YtmCompactMediaItemImage',
  'ytm-channel-featured-video-renderer a:has(> ytm-thumbnail-cover)',
].join(',')

const excluded = [
  'ytm-ad-slot-renderer', 'ytm-promoted-video-renderer', 'ytm-promoted-sparkles-web-renderer',
  'ytm-compact-playlist-renderer', 'ytm-playlist-renderer', 'ytm-radio-renderer', 'ytm-compact-radio-renderer',
  'ytd-ad-slot-renderer', 'ytd-in-feed-ad-layout-renderer', 'ytd-display-ad-renderer',
  'ytd-promoted-video-renderer', 'ytd-compact-promoted-video-renderer', 'ytd-promoted-sparkles-web-renderer',
  'ytd-radio-renderer', 'ytd-compact-radio-renderer', 'ytd-grid-radio-renderer',
  'ytd-playlist-renderer', 'ytd-grid-playlist-renderer', 'ytd-compact-playlist-renderer',
  'ad-slot-renderer', 'ytm-companion-slot', 'ytm-companion-ad-renderer',
].join(',')

export function videoId(url: string): string | null {
  const raw = url.trim()
  if (!raw || /[\s\\…]|\.\.\.|%e2%80%a6/i.test(raw)) return null
  let parsed: URL
  try {
    // X sometimes displays a full destination without its scheme.
    parsed = new URL(/^(?:https?:)?\/\//i.test(raw) ? raw : 'https://' + raw, 'https://www.youtube.com')
  } catch {
    return null
  }
  const { protocol, hostname, port, username, password, pathname, searchParams } = parsed
  if (!/^https?:$/.test(protocol) || port || username || password) return null

  if (hostname === 'youtu.be' || hostname === 'www.youtu.be') {
    return pathname.match(/^\/([\w-]{11})\/?$/)?.[1] ?? null
  }
  if (/^(?:www\.)?youtube-nocookie\.com$/.test(hostname)) {
    return pathname.match(/^\/embed\/([\w-]{11})\/?$/)?.[1] ?? null
  }
  if (!/^(?:(?:www|m|music)\.)?youtube\.com$/.test(hostname)) return null
  if (pathname === '/watch') {
    const ids = searchParams.getAll('v')
    return ids.length === 1 && /^[\w-]{11}$/.test(ids[0]) ? ids[0] : null
  }
  return pathname.match(/^\/(?:shorts|live|embed|v)\/([\w-]{11})\/?$/)?.[1] ?? null
}

export function match(card: HTMLElement) {
  // Individual music videos can also have list=RD and start_radio=1.
  if (card.closest(excluded) || card.querySelector('yt-collection-thumbnail-view-model, yt-collections-stack, ytd-thumbnail-overlay-side-panel-renderer')) return null
  const href = card.getAttribute('href')
  if (!href) return null
  const id = videoId(/^\/(?!\/)/.test(href) ? 'https://www.youtube.com' + href : href)
  const host = card.id === 'wc-endpoint'
    ? card.querySelector<HTMLElement>('ytd-thumbnail, #thumbnail-container') ?? card
    : card
  return id ? { id, host } : null
}

// One element plays the preview of whichever card is hovered or, on mobile, in focus.
export const previews = 'ytd-video-preview, ytm-video-preview'

// Find the card that a preview covers. The preview must play the video of that card.
export function covered(cards: { id: string; host: HTMLElement }[]) {
  for (const preview of document.querySelectorAll<HTMLElement>(previews)) {
    const { left, top, width, height } = preview.getBoundingClientRect()
    // Mobile puts the preview on a card some time before showing it.
    if (!width || getComputedStyle(preview).opacity === '0') continue
    const x = left + width / 2
    const y = top + height / 2
    for (const { id, host } of cards) {
      const r = host.getBoundingClientRect()
      if (x > r.left && x < r.right && y > r.top && y < r.bottom &&
        [...preview.querySelectorAll('a')].some(link => videoId(link.href) === id)) return { preview, host }
    }
  }
}
