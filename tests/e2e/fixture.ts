import { test as base, chromium } from '@playwright/test'
import { cpSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
export { expect } from '@playwright/test'

export const test = base.extend<{ extensionId: string; grantX: boolean; mobileSafari: boolean }>({
  grantX: [false, { option: true }],
  mobileSafari: [false, { option: true }],
  context: async ({ grantX, mobileSafari }, use, info) => {
    const build = resolve('dist/chrome')
    const dir = grantX || mobileSafari ? info.outputPath('extension') : build
    if (grantX || mobileSafari) {
      // Headless Chromium cannot accept the native host permission prompt.
      // Change only a temporary test copy. The popup must still opt in to X.
      cpSync(mobileSafari ? resolve('dist/safari') : build, dir, { recursive: true })
      const path = resolve(dir, 'manifest.json')
      const manifest = JSON.parse(readFileSync(path, 'utf8'))
      // Chromium needs a service worker to exercise the Safari bundle offline.
      if (mobileSafari) manifest.background = { service_worker: 'background.js' }
      if (grantX) {
        manifest.host_permissions.push('https://x.com/*')
        delete manifest.optional_host_permissions
      }
      writeFileSync(path, JSON.stringify(manifest))
    }
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium', headless: true, hasTouch: mobileSafari, isMobile: mobileSafari, ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--disable-extensions-except=' + dir, '--load-extension=' + dir],
    })
    // The suite never contacts live sites. Page-specific routes override this.
    await context.route('https://**/*', route => route.abort())
    try { await use(context) } finally { await context.close() }
  },
  extensionId: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker')
    await use(new URL(worker.url()).hostname)
  }
})
