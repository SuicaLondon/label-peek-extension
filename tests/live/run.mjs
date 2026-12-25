// Checks that the built extension still shows a badge for every label on the real YouTube, signed out.
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// The offline tests pass their own list and less patience.
const [list = new URL('videos.json', import.meta.url), seconds = 60] = process.argv.slice(2)
const checks = JSON.parse(readFileSync(list, 'utf8'))
const build = resolve('dist/chrome')

// An empty path gives the browser a temporary profile.
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: true, ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--disable-extensions-except=' + build, '--load-extension=' + build],
})
try {
  await run()
} finally {
  await context.close()
}

async function run() {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
  const popup = await context.newPage()
  await popup.goto(`chrome-extension://${new URL(worker.url()).hostname}/index.html`)
  // The boxes are only right once the popup has loaded the saved settings.
  await popup.locator('main:not([inert])').waitFor()
  // Captured with a camera is off by default.
  for (const { label } of checks) await popup.locator('#' + label).check()

  const page = await context.newPage()
  const replies = new Map()
  // Only the extension's own requests select fields. Let one through per label.
  await page.route(/\/youtubei\/v1\/(next|player)\?.*fields=/, route => {
    const request = route.request()
    const url = new URL(request.url())
    const lookup = url.pathname.split('/').pop()
    const { videoId } = request.postDataJSON()
    if (!checks.some(check => check.lookup === lookup && check.video === videoId)) return route.abort()
    replies.set(lookup + videoId, read(request))
    // Also ask why YouTube refuses a lookup. The extension leaves that out and ignores the answer.
    if (lookup === 'player') url.searchParams.set('fields', url.searchParams.get('fields') + ',playabilityStatus.reason')
    return route.fallback({ url: url.href })
  })

  const videos = new Set(checks.map(check => check.video))
  const failure = await page.goto('https://www.youtube.com/watch_videos?video_ids=' + [...videos], { waitUntil: 'domcontentloaded' })
    .then(response => response.ok() ? undefined : 'HTTP ' + response.status(), error => error.message.split('\n')[0])
  if (failure) {
    console.log('✗ No label was checked. YouTube did not load: ' + failure)
    process.exitCode = 1
    return
  }

  // Wait until every label is settled. The extension stores a result after each lookup, even if it found nothing.
  const deadline = Date.now() + seconds * 1000
  let stored
  let badges
  let settled
  do {
    await page.waitForTimeout(100)
    stored = await popup.evaluate(() => chrome.storage.local.get(null))
    badges = await Promise.all(checks.map(({ label, video }) =>
      page.locator(`a[href*="${video}"] .lp-badge[data-label="${label}"]`).filter({ visible: true }).count()))
    settled = checks.every(({ label, lookup, video }, i) => {
      const result = stored['video:' + video]?.[label]
      if (result) return !result.value || badges[i]
      // The extension pauses after a rejection. Labels it has not looked up by then stay unchecked.
      return stored.pauseUntil && !replies.has(lookup + video)
    })
  } while (!settled && Date.now() < deadline)

  for (const [i, check] of checks.entries()) {
    const [state, reason] = badges[i] ? ['badge appeared'] : await explain(check)
    console.log(`${reason ? '✗' : '✓'} ${check.name}: ${state} on https://youtu.be/${check.video}${reason ? '. ' + reason : ''}`)
    if (reason) process.exitCode = 1
  }

  // Why a badge is missing.
  async function explain({ label, lookup, video }) {
    const value = stored['video:' + video]?.[label]?.value
    if (value) return ['no badge', 'The extension found the label, but showed no badge.']
    if (value === false) {
      return ['no badge', 'YouTube answered, but the video no longer has the label. Replace it in tests/live/videos.json, unless its page still shows the label.']
    }
    const reply = await replies.get(lookup + video)
    if (reply) {
      const reason = refusal(reply)
      if (reason) return ['no badge', 'YouTube refused the lookup: ' + reason]
      return ['no badge', 'YouTube answered, but the extension could not read the label in the answer.']
    }
    if (reply === null) return ['not checked', 'YouTube sent no usable reply to the lookup.']
    if (stored.pauseUntil) {
      const rejected = (await Promise.all(replies.values())).find(other => other && other.status !== 200)
      return ['not checked', 'The extension paused because YouTube refused another lookup: ' + refusal(rejected)]
    }
    if (await page.locator(`a[href*="${video}"]`).count()) return ['not checked', 'The page lists the video, but the extension did not look it up.']
    const { origin, pathname } = new URL(page.url())
    return ['not checked', `The page YouTube opened does not list the video: ${origin + pathname}. If it is gone, replace it in tests/live/videos.json.`]
  }
}

// What YouTube sent back, or null for no reply at all or a redirect, which the extension does not follow.
async function read(request) {
  const response = await request.response().catch(() => null)
  return response && { status: response.status(), body: await response.json().catch(() => ({})) }
}

function refusal({ status, body }) {
  if (status !== 200) return `HTTP ${status} ${body.error?.message ?? ''}`.trim()
  const { playabilityStatus } = body
  if (playabilityStatus && playabilityStatus.status !== 'OK') return playabilityStatus.reason ?? playabilityStatus.status
}
