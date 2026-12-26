import type { BrowserContext, Page, Worker } from '@playwright/test'
import type { Preferences } from '../../src/settings'
import { test, expect } from './fixture'
import { playerReply, playerVersion } from './player-version'

test.use({ grantX: true })

const id = 'testVideo02'
const ai = '.lp-badge[data-label="ai"]'
const paid = '.lp-badge[data-label="paid"]'
const preview = (href: string) => `<div data-testid="card.wrapper"><a href="${href}">YouTube</a></div>`

test('X shows an AI badge when the full link is hidden behind an ellipsis', async ({ context, page: youtube, extensionId }) => {
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/index.html`)
  await expect(popup.locator('#version')).toHaveText(await popup.evaluate(() => chrome.runtime.getManifest().version))
  await popup.locator('#x').click()
  await popup.locator('#paid').uncheck()
  await popup.locator('#language').uncheck()
  await popup.locator('#enabled').check()
  await expect.poll(() => popup.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length)).toBe(1)

  const requests: string[] = []
  await youtube.route('https://www.youtube.com/**', route => {
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main>' })
    const { videoId } = route.request().postDataJSON()
    requests.push(videoId)
    const items = [{ howThisWasMadeSectionViewModel: { bodyHeader: { content: 'Made with AI' } } }]
    const content = { structuredDescriptionContentRenderer: { items } }
    return route.fulfill({ json: {
      currentVideoEndpoint: { watchEndpoint: { videoId } },
      engagementPanels: [{ engagementPanelSectionListRenderer: { content } }],
    } })
  })
  await youtube.goto('https://www.youtube.com/')
  const x = await context.newPage()
  await x.route('https://x.com/home', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta charset="utf-8"><article data-testid="tweet">
      <div data-testid="tweetText">
        <a href="https://t.co/clip"><span hidden>https://www.</span>youtube.com/watch?v=${id.slice(0, 6)}<span hidden id="tail"></span><span aria-hidden="true">…</span></a>
      </div>
      <div data-testid="card.wrapper">
        <a href="https://t.co/clip"><div data-testid="card.layoutLarge.media" style="position:relative;width:515px;height:270px;overflow:hidden">Preview</div></a>
        <a href="https://t.co/clip">From youtube.com</a>
      </div>
    </article>`,
  }))
  await x.bringToFront()
  await x.goto('https://x.com/home')
  await expect(x.locator('article')).toBeVisible()
  // Leave X active while exercising the popup in a separate extension document.
  const checkStatus = () => popup.evaluate(() => document.getElementById('x')!.click())
  await checkStatus()
  await expect(popup.locator('#notice')).toContainText('Could not match')
  expect(requests).toEqual([])
  await x.locator('#tail').evaluate((el, text) => { el.textContent = text }, id.slice(6))
  const badge = x.locator('article').locator(ai)
  await expect(badge).toBeVisible({ timeout: 3000 })
  await checkStatus()
  await expect(popup.locator('#notice')).toContainText('Labels added')
  expect(await popup.locator('#notice').textContent()).not.toContain(id)
  expect(await popup.evaluate(() => document.body.scrollHeight)).toBeLessThanOrEqual(600)
  const media = await x.locator('[data-testid$=".media"]').boundingBox()
  const box = await badge.boundingBox()
  expect(box!.x).toBeGreaterThanOrEqual(media!.x)
  expect(box!.x + box!.width).toBeLessThanOrEqual(media!.x + media!.width)
  expect(box!.y).toBeGreaterThanOrEqual(media!.y)
  expect(box!.y + box!.height).toBeLessThanOrEqual(media!.y + media!.height)
  await x.locator('#tail').evaluate(el => { el.textContent = '' })
  await expect(badge).toHaveCount(0)
  await checkStatus()
  await expect(popup.locator('#notice')).toContainText('Could not match')
  await x.locator('#tail').evaluate((el, text) => { el.textContent = text }, id.slice(6))
  await expect(badge).toBeVisible()
  await popup.evaluate(() => document.getElementById('clear')!.click())
  await expect(badge).toHaveCount(0)
  await expect(popup.locator('#notice')).toContainText('Cache cleared')
  expect(requests).toEqual([id])
})

test('X opts in, relays through YouTube and shares cached disclosures without sharing preferences', async ({ context, page: youtube, extensionId }) => {
  const requests: string[] = []
  const unexpected: string[] = []
  await context.route('https://**/*', route => {
    unexpected.push(route.request().url())
    return route.abort()
  })

  // Only the YouTube tab can answer. A background or X fetch hits the guard above.
  await youtube.route('https://www.youtube.com/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html>${playerVersion}<style>a { display:block; width:240px; height:130px }</style><main></main>`,
    })
    const { videoId } = route.request().postDataJSON()
    requests.push(`${path}:${videoId}`)
    if (path === '/youtubei/v1/player') {
      const paidContentOverlayRenderer = { text: { simpleText: 'Includes paid promotion' } }
      const audioTrack = { id: 'pt-BR.4', displayName: 'Portuguese (BR) original' }
      return route.fulfill(playerReply(route.request(), {
        videoDetails: { videoId }, playabilityStatus: { status: 'OK' },
        paidContentOverlay: { paidContentOverlayRenderer },
        streamingData: { adaptiveFormats: [{ audioTrack }] },
      }))
    }
    const items = [{ howThisWasMadeSectionViewModel: { bodyHeader: { content: 'Made with AI' } } }]
    const content = { structuredDescriptionContentRenderer: { items } }
    return route.fulfill({ json: {
      currentVideoEndpoint: { watchEndpoint: { videoId } },
      engagementPanels: [{ engagementPanelSectionListRenderer: { content } }],
    } })
  })
  await youtube.goto('https://www.youtube.com/')

  const x = await context.newPage()
  await x.route('https://x.com/home', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><style>article { height:90px }</style>
      <article id="post">
        <a href="https://t.co/one" title="https://youtu.be/${id}">Video</a>
        ${preview('https://t.co/one')}
      </article>
      <article>${preview('https://t.co/unresolved')}</article>
      <div data-testid="DMDrawer"><article>${preview('https://youtu.be/testVideo04')}</article></div>`,
  }))
  await x.goto('https://x.com/home')
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/index.html`)
  await popup.locator('#x').click()
  await expect(popup.locator('#enabled')).not.toBeChecked()
  await popup.locator('#paid').uncheck()
  await popup.locator('#language').uncheck()
  expect(requests).toEqual([])

  await popup.locator('#enabled').check()
  await expect(popup.locator('main')).not.toHaveAttribute('inert')
  await expect(popup.locator('#enabled')).toBeChecked()
  await x.bringToFront()
  await expect(x.locator('#post').locator(ai)).toBeVisible()
  await expect(x.locator('.lp-badge')).toHaveCount(1)
  expect(requests).toEqual([`/youtubei/v1/next:${id}`])

  await popup.locator('#youtube').click()
  await expect(popup.locator('#paid')).toBeChecked()
  await youtube.bringToFront()
  await youtube.locator('main').evaluate((el, videoId) => {
    el.innerHTML = `<a id="thumbnail" href="/watch?v=${videoId}"></a>`
  }, id)
  await expect(youtube.locator(ai)).toBeVisible()
  await expect(youtube.locator(paid)).toBeVisible()
  await expect(youtube.locator('[data-label=language]')).toHaveText('PT')
  await expect(x.locator(paid)).toHaveCount(0)
  await expect(x.locator('.lp-badges[data-signature]')).toHaveCount(0)
  expect(await x.locator('#post').innerHTML()).not.toContain('pt-BR')

  await popup.locator('#x').click()
  await popup.locator('#language').check()
  await x.bringToFront()
  await expect(x.locator('[data-label=language]')).toHaveText('PT')
  await expect(x.locator(paid)).toHaveCount(0)
  // The signed-out site has no card.wrapper. Its image may load after the link.
  await x.route('https://pbs.twimg.com/card_img/**', route => route.abort())
  await x.locator('#post').evaluate(post => {
    post.querySelector('[data-testid="card.wrapper"]')!.outerHTML =
      '<a id="preview" href="https://t.co/one" style="display:block;width:180px;height:72px"><div><img style="width:180px;height:72px"></div></a>'
  })
  const image = x.locator('#preview img')
  await expect(x.locator('#preview .lp-badge')).toHaveCount(0)
  const loadImage = () => image.evaluate(el => el.setAttribute('src', 'https://pbs.twimg.com/card_img/123/preview'))
  await loadImage()
  await expect(x.locator('#preview').locator(ai)).toBeVisible()
  await expect(x.locator('#preview [data-label=language]')).toHaveText('PT')
  await image.evaluate(el => el.removeAttribute('src'))
  await expect(x.locator('#preview .lp-badge')).toHaveCount(0)
  await loadImage()
  await expect(x.locator('#preview').locator(ai)).toBeVisible()
  await x.evaluate(() => {
    history.pushState(null, '', '/i/chat/thread')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await expect(x.locator('.lp-badge')).toHaveCount(0)
  await popup.evaluate(() => document.getElementById('x')!.click())
  await expect(popup.locator('#notice')).toContainText('No visible link preview')
  expect(requests).toEqual([`/youtubei/v1/next:${id}`, `/youtubei/v1/player:${id}`])
  expect(unexpected).toEqual([])
})

test('without a YouTube tab the background tries once and skips a rejection', async ({ context, page, extensionId }) => {
  const worker = context.serviceWorkers()[0]
  // Capture the network boundary of the real extension worker, including a
  // rejected response. No tab, account or external connection is needed.
  await worker.evaluate(() => {
    const requests: string[] = []
    Object.assign(globalThis, { requests })
    globalThis.fetch = async (url, init) => {
      const { videoId } = JSON.parse(String(init?.body))
      requests.push([new URL(String(url)).pathname, videoId, init?.credentials, init?.referrerPolicy].join(':'))
      return new Response('', { status: 403 })
    }
  })
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/index.html`)
  await popup.locator('#x').click()
  await popup.locator('#paid').uncheck()
  await popup.locator('#language').uncheck()
  await popup.locator('#enabled').check()
  await expect.poll(() => popup.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length)).toBe(1)
  await page.route('https://x.com/home', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><article>${preview('https://youtu.be/' + id)}</article>`,
  }))
  const tabs = context.pages().length
  await page.bringToFront()
  await page.goto('https://x.com/home')
  const stored = (key: string) => popup.evaluate(async k => (await chrome.storage.local.get(k))[k], 'video:' + key)
  await expect.poll(() => stored(id)).toMatchObject({ ai: { value: null } })
  await page.reload()
  await expect(page.locator('.lp-badge')).toHaveCount(0)
  await popup.evaluate(() => document.getElementById('x')!.click())
  await expect(popup.locator('#notice')).toContainText('Check incomplete')
  expect(await worker.evaluate(() => Reflect.get(globalThis, 'requests'))).toEqual([
    `/youtubei/v1/next:${id}:omit:no-referrer`,
  ])
  expect(context.pages()).toHaveLength(tabs)
})

test('a visible X preview waits for an opening YouTube tab to accept lookups', async ({ context, page: youtube, extensionId }) => {
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/index.html`)
  await popup.locator('#x').click()
  await popup.locator('#paid').uncheck()
  await popup.locator('#language').uncheck()
  await popup.locator('#enabled').check()
  await expect.poll(() => popup.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length)).toBe(1)

  // Hold the document before document_idle so the tab exists without a receiver.
  let finish!: () => void
  const held = new Promise<void>(resolve => { finish = resolve })
  const requests: string[] = []
  await youtube.route('https://www.youtube.com/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><script src="/wait.js"></script><main></main>' })
    if (path === '/wait.js') {
      await held
      return route.fulfill({ contentType: 'text/javascript', body: '' })
    }
    const { videoId } = route.request().postDataJSON()
    requests.push(path + ':' + videoId)
    const items = [{ howThisWasMadeSectionViewModel: { bodyHeader: { content: 'Made with AI' } } }]
    const content = { structuredDescriptionContentRenderer: { items } }
    return route.fulfill({ json: {
      currentVideoEndpoint: { watchEndpoint: { videoId } },
      engagementPanels: [{ engagementPanelSectionListRenderer: { content } }],
    } })
  })
  const worker = context.serviceWorkers()[0]
  await worker.evaluate(() => {
    chrome.runtime.onMessage.addListener(message => {
      if (message.type === 'check') Reflect.set(globalThis, 'previewChecked', true)
    })
  })
  await youtube.goto('https://www.youtube.com/', { waitUntil: 'commit' })
  const x = await context.newPage()
  await x.route('https://x.com/home', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><article data-testid="tweet">
      <a title="https://www.youtube.com/watch?v=${id}" href="https://t.co/clip">youtube.com/watch?v=test…</a>
      <div data-testid="card.wrapper">
        <a href="https://t.co/clip"><div data-testid="card.layoutLarge.media" style="width:510px;height:265px">Preview</div></a>
        <a href="https://t.co/clip">From youtube.com</a>
      </div>
    </article>`,
  }))
  try {
    await x.bringToFront()
    await x.goto('https://x.com/home')
    await expect.poll(() => worker.evaluate(() => Reflect.get(globalThis, 'previewChecked'))).toBe(true)
    await expect.poll(() => youtube.evaluate(() => document.readyState)).toBe('loading')
  } finally {
    finish()
  }
  await expect(x.locator(ai)).toBeVisible({ timeout: 3000 })
  await expect(x.locator(ai)).toHaveText('AI')
  await expect(x.locator(ai).locator('svg')).toHaveCount(1)
  expect(requests).toEqual(['/youtubei/v1/next:' + id])
})

test('resetting X turns it off and keeps the default settings', async ({ context, extensionId }) => {
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/index.html`)
  await popup.locator('#x').click()
  await popup.locator('#enabled').check()
  await popup.locator('#style').selectOption('text')
  const state = () => popup.evaluate(async () => {
    const { x } = await chrome.storage.local.get('x') as { x: { enabled: boolean; style: string } }
    return { enabled: x.enabled, style: x.style, scripts: (await chrome.scripting.getRegisteredContentScripts()).length }
  })
  await expect.poll(state).toEqual({ enabled: true, style: 'text', scripts: 1 })
  // The test copy always has X access, so only pretend to remove it.
  const revoke = () => {
    chrome.permissions.remove = (async () => true) as typeof chrome.permissions.remove
    chrome.permissions.contains = (async () => false) as typeof chrome.permissions.contains
  }
  await popup.evaluate(revoke)
  await context.serviceWorkers()[0].evaluate(revoke)
  await popup.locator('#reset').click()
  await expect(popup.locator('#status')).toContainText('Defaults restored')
  await expect.poll(state).toEqual({ enabled: false, style: 'icon-text', scripts: 0 })
  await expect(popup.locator('#enabled')).not.toBeChecked()
  await expect(popup.locator('main')).not.toHaveAttribute('inert')
})

test.describe('settings changed while the background checks X access', () => {
  const stored = (popup: Page) => popup.evaluate(async () => {
    const { x } = await chrome.storage.local.get('x') as { x?: Preferences }
    const scripts = await chrome.scripting.getRegisteredContentScripts()
    return { enabled: x?.enabled, style: x?.style, position: x?.position, labels: x?.labels, scripts: scripts.length }
  })

  // The test copy always has X access, so pretend to grant and remove it.
  async function setAccess(contexts: (Page | Worker)[], granted: boolean) {
    for (const target of contexts) {
      await (target as Page).evaluate(granted => {
        chrome.permissions.request = (async () => true) as typeof chrome.permissions.request
        chrome.permissions.remove = (async () => true) as typeof chrome.permissions.remove
        chrome.permissions.contains = (async () => granted) as typeof chrome.permissions.contains
      }, granted)
    }
  }

  // Hold the background's next read of the X settings, before or after it happens.
  async function holdRead(worker: Worker, when: 'before' | 'after') {
    await worker.evaluate(when => {
      const { local } = chrome.storage
      const get = local.get.bind(local) as (key: unknown) => Promise<unknown>
      Object.assign(globalThis, { held: false })
      local.get = (async (key: unknown) => {
        if (key !== 'x') return get(key)
        local.get = get as typeof local.get
        const early = when === 'after' ? await get(key) : undefined
        await new Promise<void>(release => Object.assign(globalThis, { held: true, release }))
        return early ?? get(key)
      }) as typeof local.get
    }, when)
    return {
      reached: () => expect.poll(() => worker.evaluate(() => Reflect.get(globalThis, 'held'))).toBe(true),
      release: () => worker.evaluate(() => Reflect.get(globalThis, 'release')()),
    }
  }

  async function open(context: BrowserContext, extensionId: string) {
    const popup = await context.newPage()
    await popup.goto(`chrome-extension://${extensionId}/index.html`)
    await popup.locator('#x').click()
    return { popup, worker: context.serviceWorkers()[0] }
  }

  test('turning X on again wins over an older access check', async ({ context, extensionId }) => {
    const { popup, worker } = await open(context, extensionId)
    await popup.locator('#enabled').check()
    await expect.poll(() => stored(popup)).toMatchObject({ enabled: true, scripts: 1 })

    await setAccess([popup, worker], false)
    const read = await holdRead(worker, 'before')
    await popup.locator('#enabled').uncheck()
    await read.reached()
    // The background has seen that access is gone. Now the user grants it again.
    await setAccess([popup, worker], true)
    await popup.locator('#enabled').check()
    await popup.waitForTimeout(200)
    await read.release()

    await expect(popup.locator('main')).not.toHaveAttribute('inert')
    await popup.waitForTimeout(300)
    await expect.poll(() => stored(popup)).toMatchObject({ enabled: true, scripts: 1 })
    await expect(popup.locator('#enabled')).toBeChecked()
  })

  test('quick edits survive when the background turns X off', async ({ context, extensionId }) => {
    const { popup, worker } = await open(context, extensionId)
    // Access disappears right after X is turned on.
    await setAccess([worker], false)
    const read = await holdRead(worker, 'after')
    await popup.locator('#enabled').check()
    await read.reached()
    await popup.locator('#style').selectOption('text')
    await popup.locator('input[value="top-right"]').check()
    await popup.locator('#camera').check()
    await popup.locator('#paid').uncheck()
    // The popup shows every edit at once, even while saving has to wait.
    await expect(popup.locator('#preview .lp-badges')).toHaveText('AIDubbedCameraEN')
    await popup.waitForTimeout(200)
    await read.release()

    await expect.poll(() => stored(popup)).toEqual({
      enabled: false, style: 'text', position: 'top-right', labels: ['ai', 'dubbed', 'language', 'camera'], scripts: 0,
    })
    await expect(popup.locator('#enabled')).not.toBeChecked()
    await expect(popup.locator('#style')).toHaveValue('text')
  })
})
