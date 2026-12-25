import { execFile } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'

function next(...labels: string[]) {
  const items = [{}, ...labels.map(content => ({ howThisWasMadeSectionViewModel: { bodyHeader: { content } } }))]
  const content = { structuredDescriptionContentRenderer: { items } }
  return {
    currentVideoEndpoint: { watchEndpoint: { videoId: 'VIDEO_ID' } },
    engagementPanels: [{ engagementPanelSectionListRenderer: { content } }],
  }
}

const player = {
  videoDetails: { videoId: 'VIDEO_ID' }, playabilityStatus: { status: 'OK' },
  paidContentOverlay: { paidContentOverlayRenderer: { text: { simpleText: 'Includes paid promotion' } } },
  streamingData: { adaptiveFormats: [{ audioTrack: { id: 'en.4', displayName: 'English original' } }] },
}

const refused = { json: { videoDetails: player.videoDetails, playabilityStatus: { status: 'UNPLAYABLE', reason: 'The page needs to be reloaded.' } } }

const labels = {
  ai: { name: 'AI', lookup: 'next' },
  dubbed: { name: 'Auto-dubbed', lookup: 'next' },
  camera: { name: 'Captured with a camera', lookup: 'next' },
  paid: { name: 'Paid promotion', lookup: 'player' },
  language: { name: 'Original language', lookup: 'player' },
}
const found: Record<string, object> = { next: { json: next('Made with AI', 'Auto-dubbed', 'Captured with a camera') }, player: { json: player } }

interface YouTube { page?: object | null; late?: number; unlisted?: string; newMarkup?: string; hidden?: string }

// Runs the command behind `pnpm test:live` against a simulated YouTube, which gives each video its label
// unless the list has another reply for it. Null is no reply at all.
function report(videos: [label: keyof typeof labels, video: string, reply?: object | null][], youtube: YouTube = {}, seconds = 15) {
  const checks = videos.map(([label, video, reply]) => ({ label, video, reply, ...labels[label] }))
  const replies = Object.fromEntries(checks.map(({ lookup, video, reply = found[lookup] }) => [`${lookup}:${video}`, reply]))
  const list = test.info().outputPath('videos.json')
  writeFileSync(list, JSON.stringify(checks))
  const args = ['--import', './tests/e2e/simulated-youtube.mjs', 'tests/live/run.mjs', list, String(seconds)]
  const env = { ...process.env, SIMULATED_YOUTUBE: JSON.stringify({ replies, ...youtube }) }
  return new Promise<{ code: unknown; output: string[]; lookups: string[] }>(resolve => {
    execFile(process.execPath, args, { env, timeout: 18_000 }, (error, stdout, stderr) => resolve({
      code: error ? error.code : 0,
      output: stdout.trim().split('\n'),
      lookups: stderr.match(/^(next|player):.+$/gm) ?? [],
    }))
  })
}

test('passes once every badge appears, even if the page and YouTube are slow, with one lookup per label', async () => {
  const { code, output, lookups } = await report([
    ['ai', 'testVideo01'],
    ['dubbed', 'testVideo02'],
    ['paid', 'testVideo03'],
    ['language', 'testVideo02'],
    ['camera', 'testVideo04', { ...found.next, delay: 1000 }],
  ], { late: 5000 })
  expect(output).toEqual([
    '✓ AI: badge appeared on https://youtu.be/testVideo01',
    '✓ Auto-dubbed: badge appeared on https://youtu.be/testVideo02',
    '✓ Paid promotion: badge appeared on https://youtu.be/testVideo03',
    '✓ Original language: badge appeared on https://youtu.be/testVideo02',
    '✓ Captured with a camera: badge appeared on https://youtu.be/testVideo04',
  ])
  expect(code).toBe(0)
  expect(lookups.sort()).toEqual(['next:testVideo01', 'next:testVideo02', 'next:testVideo04', 'player:testVideo02', 'player:testVideo03'])
})

test('says that the extension paused after a rejection, and still reports the lookup already sent', async () => {
  // By the time the rejection arrives, the extension has sent the lookup for the third video too.
  const { code, output } = await report([
    ['paid', 'testVideo01', refused],
    ['ai', 'testVideo02', { status: 429, json: { error: { message: 'Resource has been exhausted (e.g. check quota).' } }, delay: 500 }],
    ['dubbed', 'testVideo03', { ...found.next, delay: 1000 }],
    ['language', 'testVideo04'],
    ['camera', 'testVideo05'],
  ])
  expect(output).toEqual([
    '✗ Paid promotion: no badge on https://youtu.be/testVideo01. YouTube refused the lookup: The page needs to be reloaded.',
    '✗ AI: no badge on https://youtu.be/testVideo02. YouTube refused the lookup: HTTP 429 Resource has been exhausted (e.g. check quota).',
    '✓ Auto-dubbed: badge appeared on https://youtu.be/testVideo03',
    '✗ Original language: not checked on https://youtu.be/testVideo04. The extension paused because YouTube refused another lookup: HTTP 429 Resource has been exhausted (e.g. check quota).',
    '✗ Captured with a camera: not checked on https://youtu.be/testVideo05. The extension paused because YouTube refused another lookup: HTTP 429 Resource has been exhausted (e.g. check quota).',
  ])
  expect(code).toBe(1)
})

test('says why each badge is missing', async () => {
  // The last three never get a result, so the command waits until its patience runs out.
  const { code, output } = await report([
    ['ai', 'labelIsGone', { json: next('Auto-dubbed') }],
    ['paid', 'refused_001', refused],
    ['language', 'notFound_01', { status: 404, contentType: 'text/html', body: '<html>' }],
    ['camera', 'noReply_001', null],
    ['dubbed', 'redirected1', { status: 302, headers: { location: 'https://www.google.com/sorry/index' } }],
    ['dubbed', 'cutOff_0001', { contentType: 'application/json', body: '{"currentVideoEndpoint":' }],
    ['ai', 'noPanel_001', { json: { ...next(), engagementPanels: [] } }],
    ['language', 'hiddenBadge'],
    ['camera', 'newMarkup_1'],
    ['paid', 'notListed_1'],
  ], { hidden: 'hiddenBadge', newMarkup: 'newMarkup_1', unlisted: 'notListed_1' }, 3)
  expect(output).toEqual([
    '✗ AI: no badge on https://youtu.be/labelIsGone. YouTube answered, but the video no longer has the label. Replace it in tests/live/videos.json, unless its page still shows the label.',
    '✗ Paid promotion: no badge on https://youtu.be/refused_001. YouTube refused the lookup: The page needs to be reloaded.',
    '✗ Original language: no badge on https://youtu.be/notFound_01. YouTube refused the lookup: HTTP 404',
    '✗ Captured with a camera: not checked on https://youtu.be/noReply_001. YouTube sent no usable reply to the lookup.',
    '✗ Auto-dubbed: not checked on https://youtu.be/redirected1. YouTube sent no usable reply to the lookup.',
    '✗ Auto-dubbed: no badge on https://youtu.be/cutOff_0001. YouTube answered, but the extension could not read the label in the answer.',
    '✗ AI: no badge on https://youtu.be/noPanel_001. YouTube answered, but the extension could not read the label in the answer.',
    '✗ Original language: no badge on https://youtu.be/hiddenBadge. The extension found the label, but showed no badge.',
    '✗ Captured with a camera: not checked on https://youtu.be/newMarkup_1. The page lists the video, but the extension did not look it up.',
    '✗ Paid promotion: not checked on https://youtu.be/notListed_1. The page YouTube opened does not list the video: https://www.youtube.com/watch_videos. If it is gone, replace it in tests/live/videos.json.',
  ])
  expect(code).toBe(1)
})

test('does not judge any label when YouTube itself does not load', async () => {
  const offline = await report([['ai', 'testVideo01']], { page: null })
  expect(offline.output).toEqual([expect.stringMatching(/^✗ No label was checked\. YouTube did not load: .*ERR_INTERNET_DISCONNECTED/)])
  expect(offline.code).toBe(1)
  const rejected = await report([['ai', 'testVideo01']], { page: { status: 429, body: 'Too many requests' } })
  expect(rejected.output).toEqual(['✗ No label was checked. YouTube did not load: HTTP 429'])
  expect(rejected.code).toBe(1)
})
