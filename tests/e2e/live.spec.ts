import { execFile } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'

// Separate from the real list, so that replacing a real video never breaks these tests.
const checks = [
  { label: 'ai', name: 'AI', lookup: 'next', video: 'testVideo01' },
  { label: 'dubbed', name: 'Auto-dubbed', lookup: 'next', video: 'testVideo02' },
  { label: 'paid', name: 'Paid promotion', lookup: 'player', video: 'testVideo03' },
  { label: 'language', name: 'Original language', lookup: 'player', video: 'testVideo04' },
  { label: 'camera', name: 'Captured with a camera', lookup: 'next', video: 'testVideo05' },
]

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

// Runs the command itself. The simulated YouTube gives every video every label unless a test changes it.
function live(changes: object = {}) {
  const everything = { next: { json: next('Made with AI', 'Auto-dubbed', 'Captured with a camera') }, player: { json: player } }
  const list = test.info().outputPath('videos.json')
  writeFileSync(list, JSON.stringify(checks))
  const args = ['--import', './tests/e2e/offline-youtube.mjs', 'tests/live/run.mjs', list]
  const env = { ...process.env, OFFLINE_YOUTUBE: JSON.stringify({ ...everything, ...changes }) }
  return new Promise<{ code: unknown; output: string[]; lookups: string[] }>(resolve => {
    execFile(process.execPath, args, { env, timeout: 15_000 }, (error, stdout, stderr) => resolve({
      code: error ? error.code : 0,
      output: stdout.trim().split('\n'),
      lookups: stderr.match(/^(next|player):.+$/gm) ?? [],
    }))
  })
}

// The whole report, where every label appeared except the given ones.
function report(problems: Record<string, string> = {}) {
  return checks.map(({ label, name, video }) =>
    `${problems[label] ? '✗' : '✓'} ${name} on https://youtu.be/${video} ${problems[label] ?? 'appeared'}`)
}

test('names every label that appeared and passes, with one lookup each', async () => {
  const { code, output, lookups } = await live()
  expect(output).toEqual(report())
  expect(code).toBe(0)
  expect(lookups.sort()).toEqual(['next:testVideo01', 'next:testVideo02', 'next:testVideo05', 'player:testVideo03', 'player:testVideo04'])
})

test('fails with the reason YouTube gives when it refuses a lookup', async () => {
  const playabilityStatus = { status: 'UNPLAYABLE', reason: 'The page needs to be reloaded.' }
  const { code, output } = await live({ player: { json: { videoDetails: player.videoDetails, playabilityStatus } } })
  const refused = 'did not appear. YouTube refused the lookup: The page needs to be reloaded.'
  expect(output).toEqual(report({ paid: refused, language: refused }))
  expect(code).toBe(1)
})

test('asks for another video when YouTube answers without the label', async () => {
  const { code, output } = await live({ 'next:testVideo01': { json: next('Auto-dubbed') } })
  expect(output).toEqual(report({
    ai: 'did not appear. YouTube answered, but this video no longer has the label. Replace it in tests/live/videos.json, unless its page still shows the label.',
  }))
  expect(code).toBe(1)
})

test('does not call a label missing when its lookup gets no reply', async () => {
  const { code, output } = await live({ 'next:testVideo05': null })
  expect(output).toEqual(report({ camera: 'was not checked. YouTube did not reply to the lookup.' }))
  expect(code).toBe(1)
})

test('waits for a slow reply', async () => {
  // The extension itself gives up after eight seconds.
  const { code, output } = await live({ 'next:testVideo05': { json: next('Captured with a camera'), delay: 6000 } })
  expect(output).toEqual(report())
  expect(code).toBe(0)
})

test('does not call any label missing when the page does not load', async () => {
  const offline = await live({ page: null })
  expect(offline.output).toEqual([expect.stringMatching(/^✗ No label was checked\. YouTube did not load: .*ERR_INTERNET_DISCONNECTED/)])
  expect(offline.code).toBe(1)
  const rejected = await live({ page: { status: 429, body: 'Too many requests' } })
  expect(rejected.output).toEqual(['✗ No label was checked. YouTube did not load: HTTP 429'])
  expect(rejected.code).toBe(1)
})

test('shows the status of a rejected lookup and does not call the labels it never looked up missing', async () => {
  // The extension pauses after a rejection. By then it has sent the lookup for the second video too.
  const { code, output } = await live({
    'next:testVideo01': { status: 429, json: { error: { message: 'Resource has been exhausted (e.g. check quota).' } }, delay: 300 },
    'next:testVideo02': { json: next('Auto-dubbed'), delay: 1000 },
  })
  const unchecked = 'was not checked. The page lists the video, but the extension did not look it up.'
  expect(output).toEqual(report({
    ai: 'did not appear. YouTube refused the lookup: HTTP 429 Resource has been exhausted (e.g. check quota).',
    paid: unchecked, language: unchecked, camera: unchecked,
  }))
  expect(code).toBe(1)
})

test('does not call a label missing when YouTube no longer lists the video', async () => {
  const { code, output } = await live({ removed: 'testVideo03' })
  expect(output).toEqual(report({
    paid: 'was not checked. The page YouTube opened does not list the video: https://www.youtube.com/watch_videos. If it is gone, replace it in tests/live/videos.json.',
  }))
  expect(code).toBe(1)
})

test('blames the extension when it cannot read an answer or does not show the label', async () => {
  const paidContentOverlay = { paidContentOverlayRenderer: { text: { simpleText: 'Contains paid promotion' } } }
  const { code, output } = await live({
    player: { json: { ...player, paidContentOverlay } },
    css: '.lp-badge[data-label=camera] { display: none !important }',
  })
  const notShown = 'did not appear. YouTube answered, but the extension did not show the label.'
  expect(output).toEqual(report({ paid: notShown, camera: notShown }))
  expect(code).toBe(1)
})
