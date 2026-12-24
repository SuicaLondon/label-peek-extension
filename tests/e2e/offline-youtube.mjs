// Stands in for YouTube while live.spec.ts runs the live test. Node loads this file first.
import { chromium } from '@playwright/test'

const youtube = JSON.parse(process.env.OFFLINE_YOUTUBE)
const launch = chromium.launchPersistentContext

chromium.launchPersistentContext = async (profile, options) => {
  const context = await launch.call(chromium, profile, {
    ...options,
    // Whatever the routes below miss fails here instead of reaching YouTube.
    args: [...options.args, '--host-resolver-rules=MAP * ~NOTFOUND'],
  })
  await context.route('https://**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/watch_videos') {
      if (youtube.page === null) return route.abort('internetdisconnected')
      return route.fulfill({ contentType: 'text/html', body: page(url), ...youtube.page })
    }
    const lookup = url.pathname.match(/^\/youtubei\/v1\/(next|player)$/)?.[1]
    if (!lookup) return route.abort()
    const { videoId } = request.postDataJSON()
    const key = `${lookup}:${videoId}`
    // Tells the spec which lookups got through.
    console.error(key)
    const answer = key in youtube ? youtube[key] : youtube[lookup]
    if (!answer) return route.abort('timedout')
    const reply = JSON.parse(JSON.stringify(answer).replaceAll('VIDEO_ID', videoId))
    // YouTube only sends what a request selects, and the extension does not select the reason.
    if (!url.searchParams.get('fields').includes('playabilityStatus.reason')) delete reply.json.playabilityStatus?.reason
    await new Promise(resolve => setTimeout(resolve, reply.delay ?? 0))
    return route.fulfill(reply)
  })
  return context
}

// The playlist panel lists the requested videos, with a related one below it.
function page(url) {
  const listed = url.searchParams.get('video_ids').split(',').filter(id => id !== youtube.removed)
  const rows = listed.map(id => `<ytd-playlist-panel-video-renderer>
    <a id="wc-endpoint" href="/watch?v=${id}&list=TLGG"><div id="thumbnail-container" style="width:100px;height:56px"></div></a>
  </ytd-playlist-panel-video-renderer>`)
  return `<!doctype html><meta charset="utf-8"><script>var ytcfg = {"STS":20802001}</script><style>${youtube.css ?? ''}</style>${rows.join('')}
    <a class="ytLockupViewModelContentImage" href="/watch?v=relatedVid1" style="display:block;width:240px;height:134px"></a>`
}
