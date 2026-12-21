import { readFileSync } from 'node:fs'
import { test, expect } from './fixture'

test.use({ mobileSafari: true, grantX: true })

test('only Safari adds the mobile site and touch controls fit narrow screens', async ({ page, extensionId }) => {
  for (const target of ['chrome', 'firefox', 'safari']) {
    const manifest = JSON.parse(readFileSync('dist/' + target + '/manifest.json', 'utf8'))
    const hosts = ['https://www.youtube.com/*']
    if (target === 'safari') hosts.push('https://m.youtube.com/*')
    expect(manifest.host_permissions).toEqual(hosts)
    expect(manifest.content_scripts[0].matches).toEqual(hosts)
    expect(manifest.optional_host_permissions).toEqual(['https://x.com/*'])
  }

  await page.goto(`chrome-extension://${extensionId}/index.html`)
  for (const width of [320, 375, 430, 812]) {
    await page.setViewportSize({ width, height: 640 })
    await expect(page.locator('.grip').first()).toBeHidden()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    expect((await page.locator('.moves button').first().boundingBox())!.width).toBeGreaterThanOrEqual(44)
  }
  await page.locator('.moves button').nth(1).tap()
  await expect(page.locator('li').first()).toHaveAttribute('data-label', 'paid')
  await page.locator('label[for="paid"]').tap()
  await expect(page.locator('#preview [data-label=paid]')).toHaveCount(0)
})

test('mobile cards deduplicate Shorts, skip ads and relay fresh X requests without cookies', async ({ context, page, extensionId }) => {
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/index.html`)
  await popup.locator('#x').tap()
  await popup.locator('#enabled').tap()
  await expect.poll(() => popup.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length)).toBe(1)
  const origin = 'https://m.youtube.com'
  await context.addCookies([{ url: origin, name: 'test', value: 'omit' }])
  const requests: string[] = []
  await page.route(origin + '/**', async route => {
    const req = route.request()
    if (req.isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <style>a {display:block;position:relative;width:160px;height:90px} .media-item-thumbnail-container {width:100%;height:180px}</style>
      <ytm-media-item><a class="media-item-thumbnail-container" href="/watch?v=testVideo01"></a></ytm-media-item>
      <a class="YtmCompactMediaItemImage" href="/watch?v=testVideo02"></a>
      <ytm-shorts-lockup-view-model>
        <a class="shortsLockupViewModelHostEndpoint reel-item-endpoint" href="/shorts/testVideo03"></a>
        <h3><a class="shortsLockupViewModelHostEndpoint shortsLockupViewModelHostOutsideMetadataEndpoint" href="/shorts/testVideo03">Title</a></h3>
      </ytm-shorts-lockup-view-model>
      <ytm-ad-slot-renderer><a class="YtmCompactMediaItemImage" href="/watch?v=testVideo04"></a></ytm-ad-slot-renderer>` })
    if (req.method() !== 'POST') return route.abort()
    const headers = await req.allHeaders()
    expect(headers.cookie).toBeUndefined()
    expect(headers.referer).toBeUndefined()
    const { videoId } = req.postDataJSON()
    if (req.url().includes('/player?')) return route.fulfill({ json: {} })
    requests.push(videoId)
    const items = [{ howThisWasMadeSectionViewModel: { bodyHeader: { content: 'Made with AI' } } }]
    const content = { structuredDescriptionContentRenderer: { items } }
    return route.fulfill({ json: {
      currentVideoEndpoint: { watchEndpoint: { videoId } },
      engagementPanels: [{ engagementPanelSectionListRenderer: { content } }],
    } })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.bringToFront()
  await page.goto(origin)
  await expect(page.locator('.lp-badge')).toHaveCount(3)
  await expect(page.locator('h3 .lp-badge, ytm-ad-slot-renderer .lp-badge')).toHaveCount(0)
  await expect(page.locator('ytm-media-item .lp-badge')).toHaveText('AI')
  await expect(page.locator('.YtmCompactMediaItemImage .lp-compact')).toHaveCount(1)
  const x = await context.newPage()
  await x.route('https://x.com/home', route => route.fulfill({
    contentType: 'text/html',
    body: '<article><div data-testid="card.wrapper"><a href="https://youtu.be/testVideo05">Video</a></div></article>',
  }))
  await x.bringToFront()
  await x.goto('https://x.com/home')
  await expect(x.locator('.lp-badge')).toBeVisible()
  expect(requests.sort()).toEqual(['testVideo01', 'testVideo02', 'testVideo03', 'testVideo05'])
})
