import { groups, Throttled, type Provider, type Results } from './types'
import type { Label } from '../settings'

const fallbackVersion = '2.20261217.11.00'
let pageVersion: string | undefined
let playerVersion: string | undefined

// Content scripts cannot read the page's variables, only the inline scripts that set them.
function pageSetting(pattern: RegExp) {
  if (typeof document === 'undefined') return
  for (const s of document.scripts) {
    const match = !s.src && s.textContent?.match(pattern)
    if (match) return match[1]
  }
}

function webVersion() {
  // The mobile page advertises an MWEB version, but this provider parses WEB responses.
  if (globalThis.location?.hostname === 'm.youtube.com') return fallbackVersion
  return pageVersion ??= pageSetting(/"INNERTUBE_CLIENT_VERSION"\s*:\s*"([\d.]+)"/) ?? fallbackVersion
}

// YouTube refuses player lookups that leave out the version of its video player.
function playbackContext() {
  playerVersion ??= pageSetting(/"STS"\s*:\s*(\d+)/)
  return playerVersion && { contentPlaybackContext: { signatureTimestamp: Number(playerVersion) } }
}

function disclosureFields(wanted: Label[]) {
  const fields = [
    'currentVideoEndpoint.watchEndpoint.videoId',
    'engagementPanels.engagementPanelSectionListRenderer.content.structuredDescriptionContentRenderer.items.howThisWasMadeSectionViewModel.bodyHeader.content',
  ]
  if (wanted.includes('ai')) fields.push('contents.twoColumnWatchNextResults.results.results.contents.videoPrimaryInfoRenderer.badges.metadataBadgeRenderer(label,accessibilityData.label)')
  return fields.join(',')
}

function playerFields(wanted: Label[]) {
  const fields = ['videoDetails.videoId', 'playabilityStatus.status']
  if (wanted.includes('paid')) fields.push('paidContentOverlay')
  if (wanted.includes('language')) fields.push('streamingData.adaptiveFormats.audioTrack(displayName,id,isAutoDubbed)')
  return fields.join(',')
}

interface PrimaryInfo {
  badges?: { metadataBadgeRenderer?: { label?: string, accessibilityData?: { label?: string } } }[]
}

interface Description {
  items?: { howThisWasMadeSectionViewModel?: { bodyHeader?: { content?: string } } }[]
}

interface NextResponse {
  currentVideoEndpoint?: { watchEndpoint?: { videoId?: string } }
  contents?: { twoColumnWatchNextResults?: { results?: { results?: {
    contents?: { videoPrimaryInfoRenderer?: PrimaryInfo }[]
  } } } }
  engagementPanels?: { engagementPanelSectionListRenderer?: {
    content?: { structuredDescriptionContentRenderer?: Description }
  } }[]
}

function disclosures(data: NextResponse, id: string, wanted: Label[]): Results {
  if (data.currentVideoEndpoint?.watchEndpoint?.videoId !== id) return {}

  // Only the current video's own badge and disclosure rows count.
  const result: Results = {}
  const rows = data.contents?.twoColumnWatchNextResults?.results?.results?.contents
  const info = rows?.find(row => row.videoPrimaryInfoRenderer)?.videoPrimaryInfoRenderer
  for (const { metadataBadgeRenderer: badge } of info?.badges ?? []) {
    if (badge?.label === 'AI' || badge?.accessibilityData?.label === 'AI: Content was made with AI') {
      result.ai = true
    }
  }

  let hasDescription = false
  let unreadableLabel = false
  for (const panel of data.engagementPanels ?? []) {
    const items = panel.engagementPanelSectionListRenderer?.content?.structuredDescriptionContentRenderer?.items
    if (!Array.isArray(items) || !items.length) continue
    hasDescription = true
    for (const item of items) {
      const section = item.howThisWasMadeSectionViewModel
      if (!section) continue
      const label = section.bodyHeader?.content?.trim()
      if (label === 'Made with AI' || label === 'Altered or synthetic content') result.ai = true
      else if (label === 'Auto-dubbed') result.dubbed = true
      else if (label === 'Captured with a camera') result.camera = true
      else unreadableLabel = true
    }
  }
  // Missing panels can indicate a restricted or incomplete response.
  const selected: Results = {}
  for (const key of ['ai', 'dubbed', 'camera'] as const) {
    if (!wanted.includes(key)) continue
    if (result[key]) selected[key] = true
    else if (hasDescription && !unreadableLabel) selected[key] = false
  }
  return selected
}

interface PlayerResponse {
  videoDetails?: { videoId?: string }
  playabilityStatus?: { status?: string }
  paidContentOverlay?: { paidContentOverlayRenderer?: { text?: { simpleText?: string } } }
  streamingData?: { adaptiveFormats?: { audioTrack?: {
    displayName?: string; id?: string; isAutoDubbed?: boolean
  } }[] }
}

function originalLanguage(data: PlayerResponse): string | false | undefined {
  const formats = data.streamingData?.adaptiveFormats
  if (!Array.isArray(formats) || !formats.length) return
  // The WEB client requests English metadata. Playback defaults can be dubs.
  let original: string | undefined
  for (const format of formats) {
    const track = format?.audioTrack
    if (!track || track.isAutoDubbed || typeof track.displayName !== 'string') continue
    if (!/\s(?:original|\(original\))$/i.test(track.displayName.trim())) continue
    const tag = typeof track.id === 'string' && /^([a-z]{2,3}(?:-[a-z0-9]{2,8})*)\.\d+$/i.exec(track.id)?.[1]
    if (!tag) return
    try {
      const locale = new Intl.Locale(tag)
      if (!locale.language || ['und', 'mul', 'zxx', 'mis'].includes(locale.language)) return
      if (original && original !== locale.baseName) return
      original = locale.baseName
    } catch {
      return
    }
  }
  return original ?? false
}

function playerResults(data: PlayerResponse, id: string, wanted: Label[]): Results {
  if (data.videoDetails?.videoId !== id || data.playabilityStatus?.status !== 'OK') return {}
  const results: Results = {}
  // Ordinary ad placements are separate from YouTube's disclosure.
  if (wanted.includes('paid')) {
    if (data.paidContentOverlay === undefined) results.paid = false
    else if (data.paidContentOverlay?.paidContentOverlayRenderer?.text?.simpleText === 'Includes paid promotion') results.paid = true
  }
  if (wanted.includes('language')) {
    const tag = originalLanguage(data)
    if (tag !== undefined) results.language = tag
  }
  return results
}

export const youtube = {
  async lookup(id, group, wanted = groups[group], version = webVersion()) {
    if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id)) return {}
    const player = group === 'player'
    // Keep requests same-origin in mobile content scripts. Background requests stay on www.
    const origin = globalThis.location?.origin === 'https://m.youtube.com' ? 'https://m.youtube.com' : 'https://www.youtube.com'
    const url = new URL(player ? '/youtubei/v1/player' : '/youtubei/v1/next', origin)
    url.searchParams.set('prettyPrint', 'false')
    url.searchParams.set('fields', player ? playerFields(wanted) : disclosureFields(wanted))

    const clientVersion = /^\d+\.\d{8}\.\d{2}\.\d{2}$/.test(version) ? version : fallbackVersion
    const client = { clientName: 'WEB', clientVersion, hl: 'en', gl: 'US' }
    try {
      const response = await fetch(url.href, {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ context: { client }, videoId: id, playbackContext: player ? playbackContext() : undefined }),
        signal: AbortSignal.timeout(8000),
      })
      if ([403, 429].includes(response.status) || response.status >= 500) throw new Throttled()
      if (!response.ok) return {}
      const data = await response.json()
      return player ? playerResults(data, id, wanted) : disclosures(data, id, wanted)
    } catch (error) {
      if (error instanceof Throttled) throw error
      return {}
    }
  },
} satisfies Provider
