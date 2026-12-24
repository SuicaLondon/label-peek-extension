// Checks that every label still appears on the real YouTube, using the built extension, signed out.
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// live.spec.ts passes its own list.
const checks = JSON.parse(readFileSync(process.argv[2] ?? new URL('videos.json', import.meta.url), 'utf8'))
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
  // Captured with a camera is off by default.
  for (const { label } of checks) await popup.locator('#' + label).check()

  const page = await context.newPage()
  const replies = new Map()
  let pending = 0
  let quietSince
  // Only the extension's own requests select fields. Let one through per label.
  await page.route(/\/youtubei\/v1\/(next|player)\?.*fields=/, route => {
    const request = route.request()
    const url = new URL(request.url())
    const lookup = url.pathname.split('/').pop()
    const { videoId } = request.postDataJSON()
    if (!checks.some(check => check.lookup === lookup && check.video === videoId)) return route.abort()
    pending++
    read(request).then(reply => {
      replies.set(lookup + videoId, reply)
      pending--
      quietSince = Date.now()
    })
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

  // The extension stores a result for every label it looked up. YouTube takes a while to fill the page,
  // but then one lookup follows the other at once.
  let stored = {}
  quietSince = Date.now()
  const done = ({ label, video }) => stored['video:' + video]?.[label]
  while (!checks.every(done) && (pending || Date.now() - quietSince < (replies.size ? 4000 : 30_000))) {
    await page.waitForTimeout(250)
    stored = await popup.evaluate(() => chrome.storage.local.get(null))
  }

  for (const check of checks) {
    const problem = await explain(check)
    console.log(`${problem ? '✗' : '✓'} ${check.name} on https://youtu.be/${check.video} ${problem ?? 'appeared'}`)
    if (problem) process.exitCode = 1
  }

  // Why a label did not appear, or nothing if it did.
  async function explain({ label, lookup, video }) {
    const value = stored['video:' + video]?.[label]?.value
    if (value) {
      const badge = page.locator(`a[href*="${video}"] .lp-badge[data-label="${label}"]`).filter({ visible: true })
      if (await badge.first().waitFor({ timeout: 4000 }).then(() => true, () => false)) return
    }
    if (value === false) {
      return 'did not appear. YouTube answered, but this video no longer has the label. Replace it in tests/live/videos.json, unless its page still shows the label.'
    }
    const reply = replies.get(lookup + video)
    if (reply) {
      const reason = refusal(reply)
      if (reason) return 'did not appear. YouTube refused the lookup: ' + reason
      return 'did not appear. YouTube answered, but the extension did not show the label.'
    }
    if (reply === null) return 'was not checked. YouTube did not reply to the lookup.'
    if (await page.locator(`a[href*="${video}"]`).count()) return 'was not checked. The page lists the video, but the extension did not look it up.'
    const { origin, pathname } = new URL(page.url())
    return `was not checked. The page YouTube opened does not list the video: ${origin + pathname}. If it is gone, replace it in tests/live/videos.json.`
  }
}

// What YouTube sent back, or null if nothing came.
async function read(request) {
  const response = await request.response().catch(() => null)
  return response && { status: response.status(), body: await response.json().catch(() => ({})) }
}

function refusal({ status, body }) {
  if (status !== 200) return `HTTP ${status} ${body.error?.message ?? ''}`.trim()
  const { playabilityStatus } = body
  if (playabilityStatus && playabilityStatus.status !== 'OK') return playabilityStatus.reason ?? playabilityStatus.status
}
