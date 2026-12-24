// Stands in for YouTube while live-test-report.spec.ts runs the live test. Node loads this file first.
import { chromium } from '@playwright/test'

const { replies, page, late = 0, unlisted, newMarkup, hidden } = JSON.parse(process.env.SIMULATED_YOUTUBE)
const launch = chromium.launchPersistentContext

chromium.launchPersistentContext = async (profile, options) => {
  const context = await launch.call(chromium, profile, {
    ...options,
    // Whatever the routes below miss fails here instead of reaching YouTube.
    args: [...options.args, '--host-resolver-rules=MAP * ~NOTFOUND'],
  })
  // The popup gets its saved settings a moment after it opens, as on a slow computer.
  await context.addInitScript(() => {
    const area = globalThis.chrome?.storage?.local
    if (!area) return
    const get = area.get.bind(area)
    area.get = async key => {
      if (key !== null) await new Promise(resolve => setTimeout(resolve, 100))
      return get(key)
    }
  })
  await context.route('https://**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/watch_videos') {
      if (page === null) return route.abort('internetdisconnected')
      return route.fulfill({ contentType: 'text/html', body: playlist(url.searchParams.get('video_ids').split(',')), ...page })
    }
    const lookup = url.pathname.match(/^\/youtubei\/v1\/(next|player)$/)?.[1]
    if (!lookup) return route.abort()
    const { videoId } = request.postDataJSON()
    // Tells the spec which lookups got through.
    console.error(`${lookup}:${videoId}`)
    const reply = JSON.parse(JSON.stringify(replies[`${lookup}:${videoId}`] ?? null).replaceAll('VIDEO_ID', videoId))
    if (!reply) return route.abort('timedout')
    // YouTube only sends what a request selects, and the extension does not select the reason.
    if (!url.searchParams.get('fields').includes('playabilityStatus.reason')) delete reply.json?.playabilityStatus?.reason
    await new Promise(resolve => setTimeout(resolve, reply.delay ?? 0))
    return route.fulfill(reply)
  })
  return context
}

// The panel lists the requested videos, all but the first one late, with a related video below it.
function playlist(ids) {
  const thumbnail = '<div id="thumbnail-container" style="width:100px;height:56px"></div>'
  const [first, ...rest] = ids.filter(id => id !== unlisted).map(id => id === newMarkup
    ? `<a href="/watch?v=${id}">${thumbnail}</a>`
    : `<ytd-playlist-panel-video-renderer><a id="wc-endpoint" href="/watch?v=${id}&list=TLGG">${thumbnail}</a></ytd-playlist-panel-video-renderer>`)
  return `<!doctype html><meta charset="utf-8"><style>a[href*="${hidden}"] .lp-badges { display: none !important }</style><main>${first}</main>
    <a class="ytLockupViewModelContentImage" href="/watch?v=relatedVid1" style="display:block;width:240px;height:134px"></a>
    <script>setTimeout(() => document.querySelector('main').insertAdjacentHTML('beforeend', ${JSON.stringify(rest.join(''))}), ${late})</script>`
}
