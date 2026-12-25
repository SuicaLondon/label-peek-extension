import { afterEach, describe, expect, it, vi } from 'vitest'
import { Throttled } from '../src/providers/types'
import { youtube } from '../src/providers/youtube'

const id = 'abcdefghijk'
const currentVideoEndpoint = { watchEndpoint: { videoId: id } }
const player = { playabilityStatus: { status: 'OK' }, videoDetails: { videoId: id } }

function next(...labels: string[]) {
  const items = [{}, ...labels.map(content => ({
    howThisWasMadeSectionViewModel: { bodyHeader: { content } },
  }))]
  const content = { structuredDescriptionContentRenderer: { items } }
  return { currentVideoEndpoint, engagementPanels: [{ engagementPanelSectionListRenderer: { content } }] }
}

function respond(data: unknown, status = 200) {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(data, { status }))
  vi.stubGlobal('fetch', request)
  return request
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('YouTube disclosures', () => {
  it('collects simultaneous disclosures, ignoring keywords in unrelated metadata', async () => {
    respond({ ...next('Made with AI', 'Auto-dubbed'), title: 'Captured with a camera' })
    expect(await youtube.lookup(id, 'disclosure')).toEqual({ ai: true, dubbed: true, camera: false })
  })

  it.each([
    ['Auto-dubbed', { ai: false, dubbed: true, camera: false }],
    ['Captured with a camera', { ai: false, dubbed: false, camera: true }],
    ['Altered or synthetic content', { ai: true, dubbed: false, camera: false }],
  ] as const)('recognizes %s independently', async (label, expected) => {
    respond(next(label))
    expect(await youtube.lookup(id, 'disclosure')).toEqual(expected)
  })

  it('keeps confirmed labels without caching an unreadable disclosure as absent', async () => {
    respond(next('Auto-dubbed', 'Unknown disclosure'))
    expect(await youtube.lookup(id, 'disclosure')).toEqual({ dubbed: true })
  })

  it('retains a confirmed AI badge when other disclosures are unavailable', async () => {
    const badges = [{ metadataBadgeRenderer: { label: 'AI' } }]
    const contents = [{ videoPrimaryInfoRenderer: { badges } }]
    respond({ currentVideoEndpoint, contents: { twoColumnWatchNextResults: { results: { results: { contents } } } } })
    expect(await youtube.lookup(id, 'disclosure')).toEqual({ ai: true })
  })

  it('distinguishes a normal video from unavailable or mismatched metadata', async () => {
    respond(next())
    expect(await youtube.lookup(id, 'disclosure')).toEqual({ ai: false, dubbed: false, camera: false })
    respond({ currentVideoEndpoint })
    expect(await youtube.lookup(id, 'disclosure')).toEqual({})
    respond(next('Made with AI'))
    expect(await youtube.lookup('xxxxxxxxxxx', 'disclosure')).toEqual({})
  })

  it('recognizes the paid promotion overlay and ignores ordinary ads', async () => {
    const paidContentOverlayRenderer = { text: { simpleText: 'Includes paid promotion' } }
    const request = respond({ ...player, paidContentOverlay: { paidContentOverlayRenderer } })
    expect(await youtube.lookup(id, 'player', ['paid'])).toEqual({ paid: true })
    const url = new URL(String(request.mock.calls[0]![0]))
    expect(url.pathname).toBe('/youtubei/v1/player')
    expect(url.searchParams.get('fields')).toBe('videoDetails.videoId,playabilityStatus.status,paidContentOverlay')
    respond({ ...player, adPlacements: [{ adPlacementRenderer: {} }] })
    expect(await youtube.lookup(id, 'player', ['paid'])).toEqual({ paid: false })
  })

  it.each([
    { ...player, playabilityStatus: { status: 'UNPLAYABLE' } },
    { ...player, videoDetails: { videoId: 'xxxxxxxxxxx' } },
    { ...player, paidContentOverlay: {} },
    {},
  ])('leaves unusable player responses unknown', async data => {
    respond(data)
    expect(await youtube.lookup(id, 'player', ['paid'])).toEqual({})
  })
})

describe('YouTube requests', () => {
  it('omits the primary AI field and unrelated results for a dubbing-only check', async () => {
    const request = respond(next('Made with AI', 'Auto-dubbed', 'Captured with a camera'))
    expect(await youtube.lookup(id, 'disclosure', ['dubbed'])).toEqual({ dubbed: true })
    const url = new URL(String(request.mock.calls[0]![0]))
    expect(url.searchParams.get('fields')).not.toContain('videoPrimaryInfoRenderer')
  })

  it('rejects invalid IDs and sends only the ID and client parameters to a fixed endpoint', async () => {
    const request = respond(next())
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    expect(await youtube.lookup('https://example.org', 'disclosure')).toEqual({})
    expect(request).not.toHaveBeenCalled()
    await youtube.lookup(id, 'disclosure', ['ai'], '2.20261220.01.00')
    const [resource, init] = request.mock.calls[0]!
    const url = new URL(String(resource))
    expect(url.origin + url.pathname).toBe('https://www.youtube.com/youtubei/v1/next')
    expect(url.searchParams.get('fields')).not.toMatch(/title|paidContentOverlay/i)
    expect(init).toMatchObject({ method: 'POST', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error' })
    expect(JSON.parse(String(init?.body))).toEqual({
      videoId: id,
      context: { client: { clientName: 'WEB', clientVersion: '2.20261220.01.00', hl: 'en', gl: 'US' } },
    })
    expect(timeout).toHaveBeenCalledWith(8000)
  })

  it.each([403, 429, 500, 503])('signals throttling for HTTP %i', async status => {
    respond({}, status)
    await expect(youtube.lookup(id, 'player', ['paid'])).rejects.toBeInstanceOf(Throttled)
  })

  it('leaves failed, malformed and timed-out responses unknown', async () => {
    const request = respond({}, 404)
    expect(await youtube.lookup(id, 'disclosure')).toEqual({})
    request.mockResolvedValueOnce(new Response('not JSON')).mockRejectedValueOnce(new Error('Timed out'))
    expect(await youtube.lookup(id, 'disclosure')).toEqual({})
    expect(await youtube.lookup(id, 'player', ['paid'])).toEqual({})
  })
})

describe('Player version', () => {
  const client = { clientName: 'WEB', clientVersion: '2.20261220.01.00', hl: 'en', gl: 'US' }

  // The provider reads its page only once, so every page gets a fresh copy.
  async function onPage(...scripts: string[]) {
    vi.resetModules()
    vi.stubGlobal('location', new URL('https://www.youtube.com/'))
    vi.stubGlobal('document', { scripts: scripts.map(textContent => ({ src: '', textContent })) })
    return (await import('../src/providers/youtube')).youtube
  }

  it('sends the number from the page with promotion and language lookups', async () => {
    const request = respond(player)
    const provider = await onPage('var ytInitialData = {}', 'ytcfg.set({"INNERTUBE_CLIENT_VERSION":"2.20261220.01.00","STS":20802001});')
    await provider.lookup(id, 'player')
    expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({
      videoId: id,
      context: { client },
      playbackContext: { contentPlaybackContext: { signatureTimestamp: 20802001 } },
    })
  })

  it('leaves the number out of the AI, dubbing and camera lookup', async () => {
    const request = respond(next())
    const provider = await onPage('ytcfg.set({"INNERTUBE_CLIENT_VERSION":"2.20261220.01.00","STS":20802001});')
    await provider.lookup(id, 'disclosure')
    expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({ videoId: id, context: { client } })
  })

  it('sends the lookup without a number when the page has none', async () => {
    const request = respond(player)
    const provider = await onPage('ytcfg.set({"INNERTUBE_CLIENT_VERSION":"2.20261220.01.00"});')
    expect(await provider.lookup(id, 'player', ['paid'])).toEqual({ paid: false })
    expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({ videoId: id, context: { client } })
  })
})

describe('Original language', () => {
  const english = { displayName: 'English (US) original', id: 'en-US.4', audioIsDefault: false }
  const dub = { displayName: 'Japanese', id: 'ja.10', audioIsDefault: true, isAutoDubbed: true }
  const audio = (...tracks: unknown[]) => ({
    ...player,
    streamingData: { adaptiveFormats: [{}, ...tracks.map(audioTrack => ({ audioTrack }))] },
  })

  it('reads the explicitly marked original even when the dub is selected by default', async () => {
    const request = respond(audio(dub, english, english))
    expect(await youtube.lookup(id, 'player', ['language'])).toEqual({ language: 'en-US' })
    const fields = new URL(String(request.mock.calls[0]![0])).searchParams.get('fields')!
    expect(fields).toContain('audioTrack(displayName,id,isAutoDubbed)')
    expect(fields).not.toMatch(/paidContentOverlay|url|caption|title/i)
  })

  it('gets both labels in one request and preserves the script and region', async () => {
    const paidContentOverlayRenderer = { text: { simpleText: 'Includes paid promotion' } }
    const request = respond({
      ...audio({ displayName: 'Chinese (Taiwan) (original)', id: 'zh-Hant-TW.4' }),
      paidContentOverlay: { paidContentOverlayRenderer },
    })
    expect(await youtube.lookup(id, 'player', ['paid', 'language'])).toEqual({ language: 'zh-Hant-TW', paid: true })
    expect(request).toHaveBeenCalledTimes(1)
    const fields = new URL(String(request.mock.calls[0]![0])).searchParams.get('fields')!
    expect(fields).toContain('audioTrack')
    expect(fields).toContain('paidContentOverlay')
  })

  it('never infers the original from a caption, default or auto-dubbed track', async () => {
    respond({
      ...audio({ displayName: 'English', id: 'en.4', audioIsDefault: true }, { ...dub, displayName: 'Japanese original' }),
      captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ languageCode: 'fr', kind: 'asr' }] } },
    })
    expect(await youtube.lookup(id, 'player', ['language'])).toEqual({ language: false })
  })

  it.each([
    audio(english, { displayName: 'Spanish original', id: 'es.4' }),
    audio({ ...english, id: 'bad id' }),
    audio({ ...english, id: 'und.4' }),
    audio({ ...english, id: 'zxx.4' }),
    audio({ ...english, id: 'mul.4' }),
    { ...player, streamingData: { adaptiveFormats: [] } },
    player,
  ])('keeps ambiguous, unavailable or invalid languages unknown without losing other results', async response => {
    respond(response)
    expect(await youtube.lookup(id, 'player')).toEqual({ paid: false })
  })

  it('does not accept an original from the wrong video or an unplayable response', async () => {
    respond(audio(english))
    expect(await youtube.lookup('xxxxxxxxxxx', 'player')).toEqual({})
    respond({ ...audio(english), playabilityStatus: { status: 'UNPLAYABLE' } })
    expect(await youtube.lookup(id, 'player')).toEqual({})
  })
})
