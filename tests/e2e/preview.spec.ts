import type { BrowserContext, Locator, Page } from '@playwright/test'
import { test, expect } from './fixture'

// YouTube plays a preview in one shared layer above the cards. These tests use a reduced copy of
// that layer, with everything YouTube draws on it marked as taken.
const first = 'testVideo01'
const second = 'testVideo02'
const labels = ['ai', 'paid', 'dubbed', 'camera', 'language']
const styles = ['icon-text', 'icon', 'text', 'emoji', 'both']
const tooltip = '.lp-tooltip'
const layer = 'ytd-video-preview, ytm-video-preview'

const controls = `<yt-inline-player-controls>
  <a class="ytmPaidContentOverlayLink taken" href="https://support.google.com/youtube">Includes paid promotion</a>
  <button class="taken" style="top:4px"></button><button class="taken" style="top:52px"></button>
  <badge-shape class="taken">1:05:53</badge-shape><yt-progress-bar class="taken"></yt-progress-bar></yt-inline-player-controls>`
const layers = {
  www: `<ytd-video-preview-loader><div class="ytdVideoPreviewLoaderVideoPreviewContainer ytdVideoPreviewLoaderHidden">
    <ytd-video-preview class="ytdVideoPreviewHost"><a class="ytdVideoPreviewMediaContainerLink"><div class="player"></div></a>
    ${controls}</ytd-video-preview></div></ytd-video-preview-loader>`,
  m: `<div id="video-preview-portal"><ytm-video-preview class="ytmVideoPreviewHost"><div class="player"></div>
    <a class="ytmVideoPreviewNavigationEndpoint"></a>${controls}</ytm-video-preview></div>`,
}
const css = `body { margin: 0 }
  [hidden] { display: none !important }
  main { position: relative; z-index: 0; padding: 70px 0 0 20px }
  .cell { position: relative; margin-bottom: 20px }
  a { display: block; height: 100% }
  nav { position: fixed; inset: 0 0 auto; height: 56px; z-index: 3; background: #fff }
  .ytdVideoPreviewLoaderVideoPreviewContainer { position: absolute }
  .ytdVideoPreviewLoaderHidden { display: none }
  ytd-video-preview { display: block; position: relative; z-index: 1; height: 100%; opacity: 0 }
  ytm-video-preview { display: block; position: absolute; z-index: 2; inset: 0; opacity: 0 }
  .ytdVideoPreviewActive, .ytmVideoPreviewHostShow { opacity: 1 }
  .player { position: absolute; inset: 0; background: #000; opacity: 0 }
  .ytdVideoPreviewPlaying .player, ytm-video-preview .player { opacity: 1 }
  .taken { position: absolute; box-sizing: border-box; background: #c22; border: 0 }
  .ytmPaidContentOverlayLink { left: 12px; top: 12px; width: 168px; height: 28px }
  button.taken { right: 4px; width: 48px; height: 48px }
  yt-progress-bar { left: 0; right: 0; bottom: 0; height: 28px }
  badge-shape.taken { right: 8px; bottom: 8px; width: 48px; height: 20px }
  .ytPlayerStoryboardHost { position: absolute; bottom: 28px; width: 160px; height: 122px; background: #28c }
  .ytBigboardStoryboardHost { position: absolute; inset: 0; background: #28c }
  .native badge-shape { display: block; height: 100% }
  .caption-window { left: 7px; right: 56px; bottom: 21px; height: 60px }
  .ytThumbnailOverlayBadgeViewModelTopStart, .shortsLockupViewModelHostBadge { position: absolute; left: 4px; top: 4px; width: 34px; height: 20px; background: #08c }`

const card = (id: string, size = 'width:500px;height:281px', content = '') =>
  `<div class="cell" style="${size}"><a id="thumbnail" class="media-item-thumbnail-container" href="/watch?v=${id}">${content}</a></div>`

// Open a page whose labels are already known, so that the tests need no lookups.
async function open(site: 'www' | 'm', cards: string, { context, page, extensionId }: { context: BrowserContext; page: Page; extensionId: string }) {
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${extensionId}/index.html`)
  const set = (prefs: object = {}) => popup.evaluate(value => chrome.storage.local.set(value), {
    youtube: { enabled: true, labels, order: labels, style: 'icon-text', position: 'top-left', direction: 'horizontal', ...prefs },
  })
  await popup.evaluate(ids => {
    const at = Date.now()
    const seen = { value: true, at }
    const none = { value: false, at }
    return chrome.storage.local.set({
      ['video:' + ids[0]]: { ai: seen, paid: seen, dubbed: seen, camera: seen, language: { value: 'en', at } },
      ['video:' + ids[1]]: { ai: none, paid: none, dubbed: seen, camera: none, language: none },
    })
  }, [first, second])
  await set()
  // Restart the background so that it reads the prepared results.
  const session = await context.newCDPSession(popup)
  await session.send('ServiceWorker.enable')
  await session.send('ServiceWorker.stopAllWorkers')
  const url = `https://${site}.youtube.com/`
  await context.route(url, route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>${css}</style><nav></nav><main>${cards}</main>`,
  }))
  // Chromium slows down animation frames in a tab behind another one.
  await page.bringToFront()
  await page.goto(url)
  await expect(page.locator('.lp-badges').first()).toBeVisible()
  // YouTube adds the layer after the first cards.
  await page.locator('body').evaluate((el, html) => el.insertAdjacentHTML('beforeend', html), layers[site])
  return { set }
}

// The badges follow a change on the page in the next frame.
const settle = (page: Page) => page.evaluate(async () => {
  for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame)
})

// Play a preview over a card in the steps that YouTube takes, or only its first steps.
async function play(cell: Locator, steps = 4) {
  await cell.evaluate(async (cell, steps) => {
    const preview = document.querySelector<HTMLElement>('ytd-video-preview, ytm-video-preview')!
    const box = preview.parentElement!
    const mobile = preview.matches('ytm-video-preview')
    const run = [
      () => {
        if (mobile) return cell.append(box)
        const { left, top, width, height } = cell.getBoundingClientRect()
        Object.assign(box.style, { left: left + scrollX + 'px', top: top + scrollY + 'px', width: width + 'px', height: height + 'px' })
        box.classList.remove('ytdVideoPreviewLoaderHidden')
      },
      () => preview.querySelector('a')!.setAttribute('href', cell.querySelector('a')!.getAttribute('href')!),
      () => preview.classList.add(mobile ? 'ytmVideoPreviewHostShow' : 'ytdVideoPreviewActive'),
      () => preview.classList.add('ytdVideoPreviewPlaying'),
    ]
    // On desktop the layer appears within one frame, and its video a little later.
    for (const [i, step] of run.slice(0, steps).entries()) {
      if (mobile ? i : i === 3) await new Promise(requestAnimationFrame)
      step()
    }
  }, steps)
  await settle(cell.page())
}

async function captions(page: Page, on: boolean) {
  await page.locator('.player').evaluate((el, on) => { el.innerHTML = on ? '<div class="caption-window taken"></div>' : '' }, on)
  await settle(page)
}

async function stop(page: Page) {
  await page.locator(layer).evaluate(preview => {
    preview.classList.remove('ytdVideoPreviewActive', 'ytdVideoPreviewPlaying', 'ytmVideoPreviewHostShow')
    if (preview.matches('ytd-video-preview')) preview.parentElement!.classList.add('ytdVideoPreviewLoaderHidden')
    preview.querySelector('a')!.removeAttribute('href')
  })
  await captions(page, false)
}

// Everything that keeps a viewer from reading the expected badges on the preview, or anything they cover.
const problems = (page: Page, expected = labels) => page.evaluate(expected => {
  const preview = document.querySelector('ytd-video-preview, ytm-video-preview')!
  const box = preview.getBoundingClientRect()
  const taken = [...preview.querySelectorAll('.taken')]
  const style = document.createElement('style')
  style.textContent = '.lp-badge { pointer-events: auto !important }'
  document.head.append(style)
  const shown = [...document.querySelectorAll<HTMLElement>('.lp-badge')].filter(badge => {
    const r = badge.getBoundingClientRect()
    return r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top &&
      badge.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  })
  const found = shown.flatMap(badge => {
    const r = badge.getBoundingClientRect()
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return [
      !badge.contains(top) && 'covered',
      (r.left < box.left + 3 || r.top < box.top + 3 || r.right > box.right - 3 || r.bottom > box.bottom - 3) && 'outside',
      ...taken.map(el => {
        const t = el.getBoundingClientRect()
        return r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top && 'over ' + el.localName + '.' + el.className
      }),
    ].filter(Boolean).map(problem => badge.dataset.label + ' ' + problem)
  })
  style.remove()
  const names = shown.map(badge => badge.dataset.label).join()
  return names === expected.join() ? found : [`shows ${names || 'nothing'}`, ...found]
}, expected)

// The tooltip belongs to one badge. It sits next to it and leaves YouTube's own notes readable.
const explained = (page: Page) => page.evaluate(() => {
  const box = (el: Element) => el.getBoundingClientRect()
  const tip = document.querySelector('.lp-tooltip')
  if (!tip) return 'nothing'
  const t = box(tip)
  const own = [...document.querySelectorAll('.lp-badge')].find(badge => {
    const b = box(badge)
    return badge.checkVisibility({ visibilityProperty: true }) && Math.abs(b.left - t.left) < 1 && (Math.abs(b.top - t.bottom) < 8 || Math.abs(t.top - b.bottom) < 8)
  })
  const over = [...document.querySelectorAll('.taken, .native')].filter(el => el.checkVisibility()).find(el => {
    const o = box(el)
    return t.left < o.right && t.right > o.left && t.top < o.bottom && t.bottom > o.top
  })
  return `${tip.textContent} at ${own?.getAttribute('data-label')}${over ? ' over ' + over.className : ''}`
})

const places = (row: Locator) => row.locator('.lp-badge').evaluateAll(badges => badges.map(badge => {
  const { x, y, width, height } = badge.getBoundingClientRect()
  return [x, y, width, height].map(Math.round).join()
}))

test('badges and their tooltip stay readable while a preview plays', async ({ context, page, extensionId }) => {
  await open('www', card(first), { context, page, extensionId })
  const notice = page.locator('.ytmPaidContentOverlayLink')
  await notice.evaluate(el => { el.style.display = 'none' })
  const cell = page.locator('.cell')
  const badge = (await cell.locator('[data-label=ai]').boundingBox())!
  const at = { x: badge.x + badge.width / 2, y: badge.y + badge.height / 2 }
  await page.mouse.move(at.x, at.y)
  await expect.poll(() => explained(page)).toBe('Made with AI at ai')

  // The mouse stays still, as for a viewer who is reading. The notice arrives a moment after the
  // preview and moves the badge away from the mouse. Its tooltip goes along.
  await play(cell)
  expect(await problems(page)).toEqual([])
  expect(await explained(page)).toBe('Made with AI at ai')
  await notice.evaluate(el => {
    el.style.display = ''
    el.parentElement!.append(el)
  })
  await settle(page)
  expect(await problems(page)).toEqual([])
  expect(await explained(page)).toBe('Made with AI at ai')
  const paid = (await page.locator(layer).locator('[data-label=paid]').boundingBox())!
  await page.mouse.move(paid.x + paid.width / 2, paid.y + paid.height / 2)
  await expect.poll(() => explained(page)).toBe('Includes paid promotion at paid')

  // A click on a badge still opens the video, and YouTube's top bar stays above the badges.
  await page.locator('.ytdVideoPreviewMediaContainerLink').evaluate(el => el.addEventListener('click', event => {
    event.preventDefault()
    el.setAttribute('data-opened', '')
  }))
  await page.mouse.click(paid.x + paid.width / 2, paid.y + paid.height / 2)
  await expect(page.locator('[data-opened]')).toHaveCount(1)
  await page.locator('nav').evaluate(el => { el.style.height = '150px' })
  expect(await page.evaluate(() => {
    document.querySelectorAll<HTMLElement>('.lp-badge').forEach(el => { el.style.pointerEvents = 'auto' })
    const { x, y } = document.querySelector('ytd-video-preview .lp-badge')!.getBoundingClientRect()
    return document.elementFromPoint(x + 2, y + 2)!.localName
  })).toBe('nav')

  await page.mouse.move(700, 600)
  await expect(page.locator(tooltip)).toHaveCount(0)
  await stop(page)
  await expect(cell.locator('.lp-badge').first()).toBeVisible()
  await expect(page.locator('.lp-badges')).toHaveCount(1)
})

test('a preview only shows the badges of the card it covers', async ({ context, page, extensionId }) => {
  const playlist = card(first).replace('</a>', '<yt-collections-stack></yt-collections-stack></a>')
  const { set } = await open('www', card(first) + card(second) + playlist, { context, page, extensionId })
  await page.setViewportSize({ width: 800, height: 1100 })
  const cells = page.locator('.cell')
  await expect(page.locator('.lp-badges')).toHaveCount(2)
  const copy = page.locator(layer).locator('.lp-badge')

  await play(cells.nth(0))
  await expect(copy).toHaveCount(5)
  // YouTube may rebuild a preview, or already play the next video while it still covers this card.
  await copy.first().evaluate(el => el.parentElement!.remove())
  await expect(copy).toHaveCount(5)
  await page.locator('.ytdVideoPreviewMediaContainerLink').evaluate((el, id) => el.setAttribute('href', '/watch?v=' + id), second)
  await expect(copy).toHaveCount(0)
  await stop(page)
  await play(cells.nth(1))
  await expect(copy).toHaveText(['Dubbed'])
  await expect(cells.nth(0).locator('.lp-badge').first()).toBeVisible()
  // YouTube plays the first video of a playlist over its cover. Playlists have no labels.
  await stop(page)
  await play(cells.nth(2))
  await expect(copy).toHaveCount(0)

  // Labels that arrive or change during a preview appear on it too.
  await stop(page)
  await set({ labels: ['ai'] })
  await play(cells.nth(0))
  await expect(copy).toHaveText(['AI'])
  await set({ labels: ['ai', 'dubbed'] })
  await expect(copy).toHaveText(['AI', 'Dubbed'])
  await set({ enabled: false })
  await expect(page.locator('.lp-badges')).toHaveCount(0)
  await set()
  await expect(copy).toHaveCount(5)
})

for (const [name, native] of [
  ['a video', 'ytThumbnailOverlayBadgeViewModelTopStart ytThumbnailOverlayBadgeViewModelMedium'],
  ['a Short', 'shortsLockupViewModelHostBadge'],
]) test(`badges stay below the New badge of ${name} when a preview starts and ends`, async ({ context, page, extensionId }) => {
  await open('www', card(first, undefined, `<span class="native ${native}"><badge-shape>New</badge-shape></span>`), { context, page, extensionId })
  await page.locator('.ytmPaidContentOverlayLink').evaluate(el => el.remove())
  const cell = page.locator('.cell')
  const before = await places(cell)
  const bottom = await page.getByText('New').evaluate(el => el.getBoundingClientRect().bottom)
  // The tooltip leaves New readable too.
  const badge = (await cell.locator('.lp-badge').first().boundingBox())!
  await page.mouse.move(badge.x + badge.width / 2, badge.y + badge.height / 2)
  await expect.poll(() => explained(page)).toBe('Made with AI at ai')
  const explanation = await page.locator(tooltip).boundingBox()
  // New still shows through the preview until its video appears. Moving up now would cover it.
  await play(cell, 3)
  const copy = page.locator(layer)
  expect(await problems(page)).toEqual([])
  expect(await places(copy)).toEqual(before)
  expect(await page.locator(tooltip).boundingBox()).toEqual(explanation)
  expect(await copy.locator('.lp-badges').evaluate(el => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(bottom)
  await play(cell)
  expect(await places(copy)).toEqual(before)
  await page.mouse.move(700, 600)
  await settle(page)
  // YouTube hides the layer first and resets the preview in a later frame.
  await page.locator('.ytdVideoPreviewLoaderVideoPreviewContainer').evaluate(el => el.classList.add('ytdVideoPreviewLoaderHidden'))
  await settle(page)
  expect(await cell.locator('.lp-badge').first().isVisible()).toBe(true)
  await stop(page)
  await expect(copy.locator('.lp-badges')).toHaveCount(0)
  expect(await places(cell)).toEqual(before)
})

test('badges on a Short keep their places when its preview starts', async ({ context, page, extensionId }) => {
  const short = card(first, 'width:202px;height:302px').replace(/id="thumbnail" class="[^"]*"/, 'class="shortsLockupViewModelHostEndpoint"')
  const { set } = await open('www', short, { context, page, extensionId })
  // YouTube's controls appear a moment later.
  await page.locator('yt-inline-player-controls').evaluate(el => el.replaceChildren())
  const cell = page.locator('.cell')
  for (const position of ['top-left', 'top-right', 'bottom-left']) {
    await set({ position })
    await expect(cell.locator(`.lp-badges[data-position=${position}]`)).toBeVisible()
    const before = await places(cell)
    await play(cell)
    expect(await problems(page), position).toEqual([])
    expect(await places(page.locator(layer)), position).toEqual(before)
    await stop(page)
  }
})

test('badges step aside once and stay there until the preview ends', async ({ context, page, extensionId }) => {
  const { set } = await open('www', card(first), { context, page, extensionId })
  const cell = page.locator('.cell')
  const copy = page.locator(layer)
  for (const position of ['top-left', 'bottom-left']) {
    await set({ position })
    await expect(cell.locator(`.lp-badges[data-position=${position}]`)).toBeVisible()
    await captions(page, true)
    await play(cell)
    expect(await problems(page), position).toEqual([])
    const aside = await places(copy)
    expect(aside).not.toEqual(await places(cell))
    // Captions come and go with every sentence, and the promotion notice fades after some seconds.
    await captions(page, false)
    await page.locator('.ytmPaidContentOverlayLink').evaluate(el => { el.style.display = 'none' })
    await settle(page)
    expect(await places(copy)).toEqual(aside)
    await page.locator('.ytmPaidContentOverlayLink').evaluate(el => { el.style.display = '' })
    await stop(page)
  }
})

test('badges give way to the pictures that YouTube shows while its progress bar is in use', async ({ context, page, extensionId }) => {
  const { set } = await open('www', card(first), { context, page, extensionId })
  const cell = page.locator('.cell')
  const row = page.locator(layer).locator('.lp-badges')
  const picture = async (html: string) => {
    await page.locator(layer).locator('yt-inline-player-controls').evaluate((el, html) => {
      el.querySelector('[class*=Storyboard]')?.remove()
      el.insertAdjacentHTML('beforeend', html)
    }, html)
    await settle(page)
  }
  // Pointing at the bar shows one small picture above it, which follows the mouse.
  const bar = page.locator('yt-progress-bar')
  await bar.evaluate((el: HTMLElement) => el.addEventListener('pointermove', event => {
    el.parentElement!.querySelector<HTMLElement>('.ytPlayerStoryboardHost')!.style.left = event.offsetX - 80 + 'px'
  }))
  for (const position of ['top-left', 'bottom-left']) {
    await set({ position })
    await expect(cell.locator(`.lp-badges[data-position=${position}]`)).toBeVisible()
    await play(cell)
    await expect(row).toBeVisible()
    await picture('<div class="ytPlayerStoryboardHost" style="left:320px"></div>')
    await expect(row).toBeVisible()
    // Only badges in the lower half are in its way.
    for (const x of [120, 400, 120, 400]) {
      await bar.hover({ position: { x, y: 10 } })
      await settle(page)
      expect(await row.isVisible(), `${position}, mouse at ${x}`).toBe(position === 'top-left' || x === 400)
    }
    // Dragging fills the whole preview with it.
    await picture('<div class="ytBigboardStoryboardHost"></div>')
    await expect(row).toBeHidden()
    const badge = (await places(row))[0].split(',').map(Number)
    await page.mouse.move(badge[0] + 5, badge[1] + 5, { steps: 2 })
    await expect(page.locator(tooltip)).toHaveCount(0)
    await picture('')
    await expect(row).toBeVisible()
    expect(await problems(page)).toEqual([])
    await stop(page)
  }
})

test('badges never leave a preview that is too small for them', async ({ context, page, extensionId }) => {
  const sizes = ['width:168px;height:94px', 'width:210px;height:118px']
  const { set } = await open('www', sizes.map(size => card(first, size)).join(''), { context, page, extensionId })
  await page.locator('.ytmPaidContentOverlayLink').evaluate(el => { el.style.maxWidth = 'calc(100% - 72px)' })
  await captions(page, true)
  for (const position of ['top-left', 'top-right', 'bottom-left']) for (const direction of ['horizontal', 'vertical']) {
    await set({ position, direction })
    await expect(page.locator(`main .lp-badges[data-position=${position}]`)).toHaveCount(sizes.length)
    for (const [i, size] of sizes.entries()) {
      await play(page.locator('.cell').nth(i))
      const lost = (await problems(page)).filter(problem => !problem.includes(' over '))
      expect(lost, [position, direction, size].join(' ')).toEqual([])
    }
  }
})

for (const site of ['www', 'm'] as const) test.describe(site === 'm' ? 'on mobile' : 'on desktop', () => {
  test.use({ mobileSafari: site === 'm', viewport: site === 'm' ? { width: 430, height: 1000 } : { width: 1000, height: 1100 } })
  // Search results, a narrow window or phone, and on desktop also a Short.
  const sizes = site === 'm' ? ['width:390px;height:219px', 'width:360px;height:202px']
    : ['width:500px;height:281px', 'width:360px;height:202px', 'width:202px;height:302px']

  for (const position of ['top-left', 'top-right', 'bottom-left']) {
    test(`${position} badges cover nothing on a preview`, async ({ context, page, extensionId }) => {
      const { set } = await open(site, sizes.map(size => card(first, size)).join(''), { context, page, extensionId })
      const cells = page.locator('.cell')
      for (const direction of ['horizontal', 'vertical']) for (const style of styles) {
        await set({ position, direction, style })
        await expect(page.locator(`main .lp-badges[data-position=${position}][data-direction=${direction}][data-style=${style}]`)).toHaveCount(sizes.length)
        for (const [i, size] of sizes.entries()) {
          const name = [style, direction, size].join(' ')
          await play(cells.nth(i))
          expect(await problems(page), name).toEqual([])
          await captions(page, true)
          expect(await problems(page), name + ' with captions').toEqual([])
          await stop(page)
        }
      }
    })
  }
})

test.describe('on mobile', () => {
  test.use({ mobileSafari: true, viewport: { width: 390, height: 740 } })

  test('badges stay on the card until its preview is visible', async ({ context, page, extensionId }) => {
    await open('m', card(first, 'width:360px;height:202px'), { context, page, extensionId })
    const cell = page.locator('.cell')
    const own = cell.locator('#thumbnail .lp-badges')
    // YouTube puts the preview on the card some time before it shows it.
    await play(cell, 2)
    await expect(own).toBeVisible()
    await expect(page.locator('.lp-badges')).toHaveCount(1)
    await play(cell)
    expect(await problems(page)).toEqual([])
    await expect(own).toBeHidden()
    await stop(page)
    await expect(own).toBeVisible()
    await expect(page.locator('.lp-badges')).toHaveCount(1)
  })
})
