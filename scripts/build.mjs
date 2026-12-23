import { build } from 'vite'
import { cp, lstat, mkdir, readFile, readdir, writeFile, rm } from 'node:fs/promises'
import { join, relative, resolve, sep } from 'node:path'
import assert from 'node:assert/strict'

const json = async name => JSON.parse(await readFile(name, 'utf8'))
const base = await json('manifest.json')
const { version } = await json('package.json')
const outDir = resolve('dist/chrome')
const shared = { configFile: false, base: './', publicDir: false, envDir: false }
const icons = [16, 32, 48, 128].map(size => 'icons/icon-' + size + '.png')
// Do not copy unrelated files from public/ or follow linked assets.
for (const dir of ['public', 'public/icons']) {
  assert((await lstat(dir)).isDirectory(), 'Expected a regular asset directory')
}
for (const file of [...icons, 'preview.jpg']) {
  const path = join('public', file)
  assert((await lstat(path)).isFile(), 'Expected a regular asset file')
  assert(!(await readFile(path)).includes('impeccable:prompt'), 'Remove design prompts before packaging assets')
}
await build({
  ...shared, root: 'src/popup',
  build: { outDir, emptyOutDir: true }
})
assert((await lstat('LICENSE')).isFile(), 'Expected a regular license file')
await cp('LICENSE', join(outDir, 'LICENSE'))
await mkdir(join(outDir, 'icons'))
for (const icon of icons) await cp(join('public', icon), join(outDir, icon))

// Content scripts need single-file classic bundles, including their styles.
for (const name of ['background', 'content']) {
  await build({
    ...shared,
    build: {
      outDir, emptyOutDir: false,
      lib: { entry: 'src/' + name + '/index.ts', name: 'LabelPeek', formats: ['iife'], fileName: () => name + '.js' }
    }
  })
}

for (const target of ['chrome', 'firefox', 'safari']) {
  const path = resolve('dist', target)
  const manifest = { ...base, version }
  if (target !== 'chrome') {
    await rm(path, { recursive: true, force: true })
    await cp(outDir, path, { recursive: true })
    manifest.background = { scripts: ['background.js'] }
  } else {
    manifest.background = { service_worker: 'background.js' }
  }
  if (target === 'safari') {
    const mobile = 'https://m.youtube.com/*'
    manifest.host_permissions = [...base.host_permissions, mobile]
    manifest.content_scripts = base.content_scripts.map(script => ({
      ...script, matches: [...script.matches, mobile]
    }))
  }
  if (target === 'firefox') {
    manifest.background.persistent = false
    manifest.browser_specific_settings = {
      gecko: {
        id: 'label-peek@local.invalid',
        strict_min_version: '140.0',
        data_collection_permissions: { required: ['websiteContent', 'browsingActivity'] }
      }
    }
  }
  await writeFile(path + '/manifest.json', JSON.stringify(manifest, null, 2) + '\n')

  const files = []
  for (const entry of await readdir(path, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    assert(entry.isFile(), 'Unexpected link in browser package')
    files.push(relative(path, join(entry.parentPath, entry.name)).split(sep).join('/')
      .replace(/^(assets\/(?:index|preview))-[\w-]+\./, '$1.'))
  }
  assert.deepEqual(files.sort(), [
    'LICENSE', 'manifest.json', 'index.html', 'content.js', 'background.js', ...icons,
    'assets/index.js', 'assets/index.css', 'assets/preview.jpg',
  ].sort(), 'Unexpected browser package contents')
}
