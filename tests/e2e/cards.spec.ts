import type { Page } from '@playwright/test'
import { test, expect } from './fixture'

const full = 'testVideo02'
const allLabels = 'aabbccddeef'
const dubbed = 'testVideo03'
const ai = '.lp-badge[data-label="ai"]'
const card = (id: string) => `<a class="ytLockupViewModelContentImage" href="/watch?v=${id}"></a>`

function response(videoId: string, source: string) {
  const labels = videoId === full ? ['Made with AI', 'Auto-dubbed'] : ['Auto-dubbed']
  if (videoId === allLabels) labels.push('Made with AI', 'Captured with a camera')
  if (source === 'player') {
    const paidContentOverlayRenderer = { text: { simpleText: 'Includes paid promotion' } }
    return {
      videoDetails: { videoId }, playabilityStatus: { status: 'OK' },
      paidContentOverlay: videoId === full || videoId === allLabels ? { paidContentOverlayRenderer } : undefined,
      streamingData: videoId === allLabels
        ? { adaptiveFormats: [{ audioTrack: { id: 'en.4', displayName: 'English original' } }] }
        : undefined,
    }
  }
  const items = labels.map(content => ({ howThisWasMadeSectionViewModel: { bodyHeader: { content } } }))
  const content = { structuredDescriptionContentRenderer: { items } }
  return { currentVideoEndpoint: { watchEndpoint: { videoId } }, engagementPanels: [{ engagementPanelSectionListRenderer: { content } }] }
}

async function feed(page: Page, cards: string, hold?: Promise<void>) {
  const stats = { requests: [] as string[], active: 0, peak: 0 }
  await page.route('https://www.youtube.com/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><meta charset="utf-8"><script>var ytcfg = {"STS":20802001}</script><style>
        body { margin: 56px }
        a { display: inline-block; width: 240px; height: 134px; background: #bbb }
        .ytThumbnailOverlayBadgeViewModelTopStart { position: absolute; left: 4px; top: 4px; height: 20px }
      </style><main>${cards}</main>`,
    })
    const source = path.match(/^\/youtubei\/v1\/(next|player)$/)?.[1]
    if (!source) return route.abort()
    const { videoId, playbackContext } = route.request().postDataJSON()
    // YouTube refuses player requests that do not name the player version on its page.
    const refused = source === 'player' && playbackContext?.contentPlaybackContext.signatureTimestamp !== 20802001
    stats.requests.push(`${source}:${videoId}`)
    stats.peak = Math.max(stats.peak, ++stats.active)
    if (hold && videoId === full && source === 'next') await hold
    // Keep each mocked request in flight long enough to expose unbounded parallelism.
    await new Promise(resolve => setTimeout(resolve, 40))
    stats.active--
    await route.fulfill({ json: refused ? { playabilityStatus: { status: 'UNPLAYABLE' } } : response(videoId, source) })
  })
  await page.goto('https://www.youtube.com/')
  return stats
}

test('multiple labels move around New and keep the thumbnail clickable', async ({ page }) => {
  await feed(page, card(full))
  const link = page.locator('a')
  await expect(link.locator('.lp-badge')).toHaveCount(3)
  const strip = link.locator('.lp-badges')
  await expect(strip).toHaveAttribute('data-style', 'icon-text')
  await expect(strip.locator('svg')).toHaveCount(3)
  await expect(link.locator(ai)).toHaveText('AI')
  const size = (await strip.boundingBox())!
  expect(size.height).toBeLessThanOrEqual(20)
  expect(size.width).toBeLessThanOrEqual(228)
  expect(await link.locator('.lp-badge').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-label'))))
    .toEqual(['ai', 'paid', 'dubbed'])

  const top = () => page.locator(ai).evaluate(el => el.getBoundingClientRect().top)
  const original = await top()
  await link.evaluate(el => el.insertAdjacentHTML('afterbegin',
    '<span class="ytThumbnailOverlayBadgeViewModelTopStart ytThumbnailOverlayBadgeViewModelMedium">New</span>'))
  const native = page.getByText('New')
  const bottom = await native.evaluate(el => el.getBoundingClientRect().bottom)
  await expect.poll(top).toBeGreaterThanOrEqual(bottom)
  await native.evaluate(el => el.remove())
  await expect.poll(top).toBe(original)

  await link.evaluate(el => el.addEventListener('click', event => {
    event.preventDefault()
    el.setAttribute('data-opened', 'yes')
  }))
  const box = (await page.locator(ai).boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await expect(page.locator('.lp-tooltip')).toBeVisible()
  await expect(page.locator('.lp-tooltip')).toHaveText(/Made with AI|\u4f7f\u7528 AI \u88fd\u4f5c/)
  await page.mouse.click(x, y)
  await expect(link).toHaveAttribute('data-opened', 'yes')
})

test('inserts cards dynamically and checks each video and source only once', async ({ page }) => {
  const stats = await feed(page, '')
  const cards = card(full) + card(full) + card(dubbed) + '<div style="height:200vh"></div>' + card('testVideo04')
  await page.locator('main').evaluate((el, html) => el.insertAdjacentHTML('beforeend', html), cards)
  await expect(page.locator(ai)).toHaveCount(2)
  await expect(page.locator('.lp-badge[data-label="dubbed"]')).toHaveCount(3)
  await expect.poll(() => stats.requests.length).toBe(4)
  expect(stats.requests.sort()).toEqual([`next:${full}`, `player:${full}`, `next:${dubbed}`, `player:${dubbed}`].sort())
  await page.locator('a').last().scrollIntoViewIfNeeded()
  await expect(page.locator('a').last().locator('.lp-badge[data-label="dubbed"]')).toBeVisible()
  expect(stats.peak).toBeLessThanOrEqual(2)
})

test('a late result only labels the card that still points to the original video', async ({ page }) => {
  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  const stats = await feed(page, card(full) + card(full), hold)
  const first = page.locator('a').first()
  await expect.poll(() => stats.requests).toContain(`next:${full}`)
  await first.evaluate((el, id) => el.setAttribute('href', '/watch?v=' + id), dubbed)
  release()
  await expect(page.locator('a').last().locator(ai)).toBeVisible()
  await expect(first.locator('.lp-badge[data-label="dubbed"]')).toBeVisible()
  await expect(first.locator('.lp-badge')).toHaveCount(1)
  expect(stats.requests.filter(key => key === `next:${full}`)).toHaveLength(1)
})

test('popup updates open cards, persists order, and clears lookup data separately', async ({ page, context, extensionId }) => {
  const stats = await feed(page, card(full))
  const badges = page.locator('.lp-badge')
  await expect(badges).toHaveCount(3)
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/index.html`)
  await popup.locator('#paid').uncheck()
  await popup.locator('#style').selectOption('text')
  await popup.locator('#labels [data-label=ai]').dragTo(popup.locator('#labels [data-label=dubbed]'))
  await expect(popup.locator('#preview .lp-badge').first()).toHaveAttribute('data-label', 'dubbed')
  await page.bringToFront()
  await expect(badges).toHaveCount(2)
  await expect(badges.first()).toHaveAttribute('data-label', 'dubbed')
  await expect(badges.last()).toHaveText('AI')
  expect(stats.requests).toHaveLength(2)

  await popup.bringToFront()
  await popup.reload()
  await expect(popup.locator('#enabled')).toBeChecked()
  await expect(popup.locator('#paid')).not.toBeChecked()
  await expect(popup.locator('#style')).toHaveValue('text')
  await expect(popup.locator('#preview .lp-badge').first()).toHaveAttribute('data-label', 'dubbed')
  await popup.locator('#enabled').uncheck()
  await expect(badges).toHaveCount(0)
  const stored = () => popup.evaluate(async () => Object.keys(await chrome.storage.local.get(null)))
  expect(await stored()).toContain('video:' + full)
  await popup.locator('#clear').click()
  await expect.poll(stored).toEqual(['youtube'])
  await expect(popup.locator('#status')).toBeVisible()
  expect(await popup.evaluate(() => document.querySelector('#status')!.getBoundingClientRect().bottom
    < document.querySelector('footer')!.getBoundingClientRect().top)).toBe(true)
  await expect(popup.locator('#paid')).not.toBeChecked()
  await popup.locator('#reset').click()
  await page.bringToFront()
  await expect(badges).toHaveCount(3)
  await expect(badges.first()).toHaveAttribute('data-label', 'ai')
  expect(stats.requests).toHaveLength(4)
})

test('clearing an active page removes badges and prevents an immediate refill', async ({ page, context, extensionId }) => {
  const stats = await feed(page, card(full))
  await expect(page.locator('.lp-badge')).toHaveCount(3)
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/index.html`)
  await popup.locator('#clear').click()
  await expect(popup.locator('#status')).toBeVisible()
  await page.bringToFront()
  await expect(page.locator('.lp-badge')).toHaveCount(0)
  expect(await popup.evaluate(async () => Object.keys(await chrome.storage.local.get(null)))).toEqual([])
  await page.locator('main').evaluate((el, html) => el.insertAdjacentHTML('beforeend', html), card(dubbed))
  await expect(page.locator('.lp-badge')).toHaveCount(1)
  expect(stats.requests.filter(key => key.endsWith(full))).toHaveLength(2)
  await page.reload()
  await expect(page.locator('.lp-badge')).toHaveCount(3)
  expect(stats.requests.filter(key => key.endsWith(full))).toHaveLength(4)
})

test('content scripts cannot enumerate stored video IDs in Chromium', async ({ page, context, extensionId }) => {
  await feed(page, card(full))
  await expect(page.locator(ai)).toBeVisible()
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/index.html`)
  const access = await popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://www.youtube.com/*' })
    const [probe] = await chrome.scripting.executeScript({
      target: { tabId: tab.id! },
      func: async () => {
        try {
          await chrome.storage.local.get(null)
          return true
        } catch {
          return false
        }
      },
    })
    return {
      trusted: Object.keys(await chrome.storage.local.get(null)).some(key => key.startsWith('video:')),
      content: probe.result,
      alarms: (await chrome.alarms.getAll()).map(alarm => alarm.name),
    }
  })
  expect(access).toEqual({ trusted: true, content: false, alarms: ['expire-cache'] })
})

test('compact labels on a 100 by 56 thumbnail avoid New and the duration', async ({ page, context, extensionId }) => {
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/index.html`)
  await popup.locator('#style').selectOption('both')
  await popup.locator('input[value=bottom-left]').check()
  await popup.locator('#camera').check()
  await page.bringToFront()
  await feed(page, `<a id="thumbnail" href="/watch?v=${allLabels}" style="width:100px;height:56px;position:relative">
    <span class="ytThumbnailOverlayBadgeViewModelTopStart">New</span>
    <span class="time" style="position:absolute;bottom:4px;right:4px;width:47px;height:18px">10:00</span>
  </a>`)
  const badges = page.locator('.lp-badge')
  await expect(badges).toHaveCount(5)
  expect(await badges.evaluateAll(nodes => {
    const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
    const host = rect('#thumbnail')
    const time = rect('.time')
    const native = rect('.ytThumbnailOverlayBadgeViewModelTopStart')
    return nodes.every(node => {
      const r = node.getBoundingClientRect()
      return r.width > 0 && r.top >= native.bottom && r.left >= host.left && r.bottom <= host.bottom &&
        r.right <= host.right && (r.right <= time.left || r.bottom <= time.top)
    })
  })).toBe(true)
})

test('a failed promotion lookup leaves the disclosure visible', async ({ page }) => {
  const stats = await feed(page, '')
  await page.route('https://www.youtube.com/youtubei/v1/player*', route => route.fulfill({ status: 403 }))
  await page.locator('main').evaluate((el, html) => el.insertAdjacentHTML('beforeend', html), card(full))
  await expect(page.locator(ai)).toBeVisible()
  await expect(page.locator('.lp-badge[data-label=paid]')).toHaveCount(0)
  expect(stats.requests).toEqual([`next:${full}`])
})

test('a page without a player version still shows the other labels', async ({ page }) => {
  const stats = await feed(page, '')
  await page.locator('script').evaluate(el => el.remove())
  await page.locator('main').evaluate((el, html) => el.insertAdjacentHTML('beforeend', html), card(full))
  await expect(page.locator(ai)).toBeVisible()
  await expect(page.locator('.lp-badge[data-label=dubbed]')).toBeVisible()
  await expect.poll(() => stats.requests.length).toBe(2)
  await expect(page.locator('.lp-badge')).toHaveCount(2)
})

test('language uses the original track and updates with a recycled video, independent of promotion', async ({ page, context, extensionId }) => {
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/index.html`)
  await popup.locator('#paid').uncheck()
  await popup.locator('#ai').uncheck()
  await popup.locator('#dubbed').uncheck()
  await page.bringToFront()
  const stats = await feed(page, '')
  const requests: string[] = []
  await page.route('https://www.youtube.com/youtubei/v1/player*', route => {
    requests.push(new URL(route.request().url()).searchParams.get('fields')!)
    const { videoId } = route.request().postDataJSON()
    const original = videoId === full ? { id: 'ja.4', displayName: 'Japanese original' }
      : { id: 'zh-Hant.4', displayName: 'Chinese (Traditional) original' }
    return route.fulfill({ json: {
      videoDetails: { videoId }, playabilityStatus: { status: 'OK' },
      streamingData: { adaptiveFormats: [
        { audioTrack: { id: 'en.10', displayName: 'English', audioIsDefault: true, isAutoDubbed: true } },
        { audioTrack: original },
      ] },
    } })
  })
  await page.locator('main').evaluate((el, html) => el.insertAdjacentHTML('beforeend', html), card(full))
  const language = page.locator('.lp-badge[data-label=language]')
  await expect(language).toHaveText('JA')
  await expect(language).toHaveAttribute('aria-label', /Japanese|\u65e5\u6587|\u65e5\u8a9e/)
  await page.locator('a').evaluate((el, id) => el.setAttribute('href', '/watch?v=' + id), dubbed)
  await expect(language).toHaveText('ZH')
  expect(requests).toHaveLength(2)
  for (const fields of requests) {
    expect(fields).toContain('audioTrack')
    expect(fields).not.toContain('paidContentOverlay')
  }
  expect(stats.requests).toEqual([])
  await popup.locator('#language').uncheck()
  await expect(language).toHaveCount(0)
})
