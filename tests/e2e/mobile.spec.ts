import type { Request } from '@playwright/test'
import { test, expect } from './fixture'
import { playerReply, playerVersion } from './player-version'

const id = 'testVideo02'
const ai = '.lp-badge[data-label="ai"]'
const paid = '.lp-badge[data-label="paid"]'
const language = '.lp-badge[data-label="language"]'

test.use({ mobileSafari: true, viewport: { width: 360, height: 740 } })

function reply(request: Request) {
  const { videoId } = request.postDataJSON()
  if (request.url().includes('/player?')) {
    const paidContentOverlayRenderer = { text: { simpleText: 'Includes paid promotion' } }
    return playerReply(request, {
      videoDetails: { videoId }, playabilityStatus: { status: 'OK' },
      paidContentOverlay: { paidContentOverlayRenderer },
      streamingData: { adaptiveFormats: [{ audioTrack: { id: 'en.4', displayName: 'English original' } }] },
    })
  }
  const items = [{ howThisWasMadeSectionViewModel: { bodyHeader: { content: 'Made with AI' } } }]
  const content = { structuredDescriptionContentRenderer: { items } }
  return {
    json: {
      currentVideoEndpoint: { watchEndpoint: { videoId } },
      engagementPanels: [{ engagementPanelSectionListRenderer: { content } }],
    },
  }
}

const labels = ['ai', 'paid', 'dubbed', 'camera', 'language']
const image = '<img src="https://pbs.twimg.com/card_img/1/a" style="width:100%;height:100%">'
const over = 'position:absolute;color:#fff;font:14px/18px sans-serif;'
const caption = (text: string) => `<div style="${over}left:12px;right:12px;bottom:12px"><div style="display:inline-flex;height:20px;padding:0 8px"><div class="taken">${text}</div></div></div>`
const text = (n: number) => `<div id="_r_${n}_-text"><a href="https://t.co/${n}" title="https://youtu.be/${id}">youtu.be/${id}</a></div>`
// Reduced copies of the live markup, with everything the sites draw over a preview marked as taken.
const short = (width: number, badge = '') => `<ytm-shorts-lockup-view-model class="cell ${badge}" style="width:${width}px;height:${width * 1.5}px">
      <a class="shortsLockupViewModelHostEndpoint reel-item-endpoint" href="/shorts/${id}" style="height:100%">
        <div class="shortsLockupViewModelHostInlineMetadata" style="${over}left:8px;right:8px;bottom:8px">
          <h3 class="shortsLockupViewModelHostMetadataTitle taken" style="margin:0;font:inherit">A title that needs<br>two lines</h3>
          <div class="shortsLockupViewModelHostMetadataSubhead taken">1.1M views</div></div>
        ${badge && `<yt-badge-view-model class="shortsLockupViewModelHostBadge taken" style="${over}left:5px;top:5px;width:32px;height:20px">${badge}</yt-badge-view-model>`}</a>
      <div class="shortsLockupViewModelHostInlineMetadataMenu taken" style="${over}top:0;right:0;width:40px;height:40px"></div>
    </ytm-shorts-lockup-view-model>`
const previews = {
  // Shorts are this wide on phones of 320, 390, 402 and 430 pixels.
  youtube: `${short(181)}${[140, 175, 181, 195].map(width => short(width, 'New')).join('')}
    <div class="cell" style="width:360px;height:202px"><a class="media-item-thumbnail-container" href="/watch?v=${id}" style="height:100%">
      <ytm-thumbnail-overlay-time-status-renderer class="taken" style="${over}right:8px;bottom:8px;width:54px;height:18px">1:02:33</ytm-thumbnail-overlay-time-status-renderer></a></div>
    <div class="cell" style="width:160px;height:90px"><a class="YtmCompactMediaItemImage" href="/watch?v=${id}" style="height:100%">
      <ytm-thumbnail-overlay-time-status-renderer class="taken" style="${over}right:4px;bottom:4px;width:40px;height:18px">12:33</ytm-thumbnail-overlay-time-status-renderer></a></div>`,
  x: `<article class="cell" style="width:300px">${text(1)}<div id="_r_1_-attachments">
      <a href="https://t.co/1" style="height:157px;position:relative">${image}${caption('A caption')}</a></div></article>
    <article class="cell" style="width:300px">${text(2)}<div id="_r_2_-attachments"><button style="padding:0;border:0;display:flex;border-radius:16px;overflow:hidden">
      <div style="width:90px;height:90px;position:relative"><div style="height:100%">${image}</div><span class="play" style="position:absolute;inset:15px;border-radius:50%;background:#3339"></span></div><div>youtube.com</div></button></div></article>
    <article data-testid="tweet" class="cell" style="width:300px"><div data-testid="card.wrapper">
      <div data-testid="card.layoutLarge.media" style="position:relative;height:157px"><a href="https://youtu.be/${id}" style="height:100%">${image}${caption('Signed in')}</a></div></div></article>`,
}

const feed = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <script>var ytcfg = {"INNERTUBE_CLIENT_NAME":"MWEB","INNERTUBE_CLIENT_VERSION":"2.20990101.00.00"}</script>${playerVersion}
  <style>body { margin: 0 } a { display: block } a.media-item-thumbnail-container { height: 202px }
  a.YtmCompactMediaItemImage { width: 160px; height: 90px }</style>
  <a class="media-item-thumbnail-container" href="/watch?v=${id}&pp=abc"></a>
  <a class="YtmCompactMediaItemImage" href="/watch?v=${id}"></a>`

test('mobile YouTube thumbnails get badges from the desktop client', async ({ context, page }) => {
  const clients: unknown[] = []
  await context.route('https://m.youtube.com/youtubei/**', route => {
    clients.push(route.request().postDataJSON().context.client)
    return route.fulfill(reply(route.request()))
  })
  await context.route('https://m.youtube.com/', route => route.fulfill({ contentType: 'text/html', body: feed }))
  await page.goto('https://m.youtube.com/')
  const large = page.locator('.media-item-thumbnail-container')
  await expect(large.locator(ai)).toHaveText('AI')
  await expect(large.locator(paid)).toBeVisible()
  await expect(large.locator(language)).toHaveText('EN')
  await expect(page.locator('.YtmCompactMediaItemImage .lp-badges')).toHaveClass(/lp-compact/)
  for (const client of clients) expect(client).toMatchObject({ clientName: 'WEB', clientVersion: expect.not.stringContaining('2099') })
})

for (const site of ['youtube', 'x'] as const) {
  test.describe('placement', () => {
    test.use({ grantX: true })

    for (const position of ['top-left', 'top-right', 'bottom-left']) test(`${position} on ${site} keeps a margin and covers nothing`, async ({ context, page, extensionId }) => {
      const popup = await context.newPage()
      await popup.goto(`chrome-extension://${extensionId}/index.html`)
      await popup.evaluate(({ id, site, labels }) => {
        const seen = { value: true, at: Date.now() }
        return chrome.storage.local.set({
          ['video:' + id]: { ai: seen, paid: seen, dubbed: seen, camera: seen, language: { value: 'en', at: Date.now() } },
          [site]: { enabled: true, labels, order: labels, style: 'icon-text', position: 'top-left', direction: 'horizontal' },
        })
      }, { id, site, labels })
      // Stopping the background too early would leave X without its content script.
      if (site === 'x') await expect.poll(() => popup.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length)).toBe(1)
      // Restart the background so that it reads the prepared results.
      const worker = context.serviceWorkers()[0]
      const session = await context.newCDPSession(popup)
      await session.send('ServiceWorker.enable')
      await session.send('ServiceWorker.stopAllWorkers')
      expect(worker).toBeTruthy()

      const url = site === 'x' ? 'https://x.com/home' : 'https://m.youtube.com/'
      await context.route(url, route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8">
        <meta name="viewport" content="width=device-width"><style>body { margin: 0 } a { display: block } .cell { display: block; position: relative; margin-bottom: 12px }</style>
        ${previews[site]}<nav style="position:fixed;left:0;right:0;top:0;height:150px;background:#fff;display:none"></nav>` }))
      await page.setViewportSize({ width: 360, height: 1700 })
      // Chromium slows down animation frames in a tab behind another one.
      await page.bringToFront()
      await page.goto(url)
      const cards = await page.locator('.cell').count()
      await expect(page.locator('.lp-badge')).toHaveCount(cards * labels.length)
      for (const direction of ['horizontal', 'vertical']) {
        for (const style of ['icon-text', 'icon', 'text', 'emoji', 'both']) {
          await popup.evaluate(value => chrome.storage.local.set(value), { [site]: { enabled: true, labels, order: labels, style, position, direction } })
          await expect(page.locator(`.lp-badges[data-position=${position}]:is([data-style=${style}][data-direction=${direction}], .lp-compact)`)).toHaveCount(cards)
          await expect.poll(() => page.evaluate(() => {
            const taken = [...document.querySelectorAll('.taken')].map(el => el.getBoundingClientRect())
            return [...document.querySelectorAll('.lp-badge')].filter(badge => {
              const r = badge.getBoundingClientRect()
              const row = badge.parentElement!
              const box = row.parentElement!.getBoundingClientRect()
              const inside = r.left >= box.left + 3 && r.top >= box.top + 3 && r.right <= box.right - 3 && r.bottom <= box.bottom - 3
              // Badges that step aside still keep to an edge of the corner that the viewer chose.
              const { left, right, top, bottom } = row.getBoundingClientRect()
              const x = row.dataset.position === 'top-right' ? box.right - right : left - box.left
              const y = row.dataset.position === 'bottom-left' ? box.bottom - bottom : top - box.top
              const near = Math.min(x, y) < 10 && y < box.height / 2
              return !inside || !near || taken.some(t => r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top)
            }).map(el => {
              const cell = el.closest('.cell')!
              return [cell.className, cell.getAttribute('style'), (el as HTMLElement).dataset.label].join(' ')
            })
          }), [style, position, direction].join(' ')).toEqual([])
        }
      }
      if (site === 'x') {
        // One icon and a full row both clear the play button and the card's rounded corner.
        for (const shown of [['ai'], labels]) {
          await popup.evaluate(value => chrome.storage.local.set(value), { x: { enabled: true, labels: shown, order: labels, style: 'icon', position, direction: 'horizontal' } })
          const row = page.locator(`.lp-tiny[data-position=${position}]`)
          await expect(row.locator('.lp-badge')).toHaveCount(shown.length)
          expect(await row.evaluate(el => {
            const r = el.getBoundingClientRect()
            const box = el.parentElement!.getBoundingClientRect()
            const mid = { x: box.left + 45, y: box.top + 45 }
            const near = Math.hypot(mid.x - Math.max(r.left, Math.min(mid.x, r.right)), mid.y - Math.max(r.top, Math.min(mid.y, r.bottom)))
            const corner = Math.hypot(Math.max(0, box.left + 16 - r.left), Math.max(0, box.top + 16 - r.top, r.bottom - box.bottom + 16))
            return { play: near >= 29.5, corner: corner <= 16 }
          }), [shown.length, position].join(' ')).toEqual({ play: true, corner: true })
        }
      }
      // Site bars without a z-index of their own stay above the badges.
      await page.locator('nav').evaluate(el => { el.style.display = 'block' })
      expect(await page.evaluate(() => {
        document.querySelectorAll<HTMLElement>('.lp-badge').forEach(el => { el.style.pointerEvents = 'auto' })
        return document.elementFromPoint(12, 12)!.tagName
      })).toBe('NAV')
    })
  })
}

test.describe('X', () => {
  test.use({ grantX: true })

  test('signed-out mobile players are checked through a mobile YouTube tab', async ({ context, page: youtube, extensionId }) => {
    const origins: (string | undefined)[] = []
    await context.route('https://m.youtube.com/youtubei/**', route => {
      origins.push(route.request().headers().origin)
      return route.fulfill(reply(route.request()))
    })
    await context.route('https://m.youtube.com/', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>${playerVersion}<main></main>` }))
    await context.route('https://x.com/home', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8">
      <article><div id="_r_1_-text"><a href="https://t.co/a" title="https://youtu.be/${id}">youtu.be/${id}</a></div>
      <div id="_r_1_-attachments"><button aria-label="Play Clip"><div class="media" style="position:relative;width:300px;height:160px">
      <img src="https://pbs.twimg.com/card_img/1/a"></div><div>youtube.com</div></button></div></article>` }))
    const popup = await context.newPage()
    await popup.goto(`chrome-extension://${extensionId}/index.html`)
    await popup.locator('#x').click()
    await popup.locator('#enabled').check()
    await expect.poll(() => popup.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length)).toBe(1)
    await youtube.goto('https://m.youtube.com/')
    const x = await context.newPage()
    await x.goto('https://x.com/home')
    const media = x.locator('.media')
    await expect(media.locator(ai)).toHaveText('AI')
    await expect(media.locator(paid)).toBeVisible()
    await expect(media.locator(language)).toHaveText('EN')
    expect(new Set(origins)).toEqual(new Set(['https://m.youtube.com']))
  })
})
