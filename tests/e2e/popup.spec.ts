import { test, expect } from './fixture'

test('all 30 badge layouts fit the preview and leave the duration clear', async ({ page, extensionId }) => {
  await page.setViewportSize({ width: 376, height: 600 })
  await page.goto(`chrome-extension://${extensionId}/index.html`)
  await page.locator('#camera').check()
  await expect(page.locator('#preview .lp-badge')).toHaveCount(5)
  await expect(page.locator('#style')).toHaveValue('icon-text')
  await expect(page.locator('#preview .lp-badge svg')).toHaveCount(5)
  await expect(page.locator('#preview [data-label=ai]')).toHaveText('AI')
  for (const style of ['icon-text', 'icon', 'emoji', 'text', 'both']) {
    await page.locator('#style').selectOption(style)
    for (const position of ['top-left', 'top-right', 'bottom-left']) {
      await page.locator(`input[value="${position}"]`).check()
      for (const direction of ['horizontal', 'vertical']) {
        await page.locator(`input[value="${direction}"]`).check()
        const row = page.locator('#preview .lp-badges')
        await expect(row).toHaveAttribute('data-direction', direction)
        await expect(row.locator('[data-label=language]')).toHaveText('EN')
        if (direction === 'vertical') {
          const tops = await row.locator('.lp-badge').evaluateAll(nodes => nodes.map(el => el.getBoundingClientRect().top))
          expect(new Set(tops).size).toBe(5)
        }
        expect(await row.evaluate(badges => {
          const box = badges.parentElement!.getBoundingClientRect()
          const time = document.querySelector('.time')!.getBoundingClientRect()
          return [...badges.children].every(el => {
            const r = el.getBoundingClientRect()
            return r.top >= box.top && r.left >= box.left && r.bottom <= box.bottom && r.right <= box.right
              && (r.right < time.left || r.bottom < time.top)
          })
        }), [style, position, direction].join(' ')).toBe(true)
      }
    }
  }
  await page.locator('#x').click()
  await expect(page.locator('#style')).toHaveValue('icon-text')
  await expect(page.locator('#notice')).toBeVisible()
  expect(await page.evaluate(() => document.body.scrollHeight)).toBeLessThanOrEqual(600)
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(376)
})

test('upgrading preserves the selection and order, and offers the new language option', async ({ page, extensionId }) => {
  await page.goto(`chrome-extension://${extensionId}/index.html`)
  await page.evaluate(() => chrome.storage.local.set({ youtube: {
    enabled: true, order: ['paid', 'ai', 'camera', 'dubbed'], labels: ['paid', 'ai'],
    style: 'emoji', position: 'top-right', direction: 'horizontal',
  } }))
  await page.reload()
  await expect(page.locator('#labels li').first()).toHaveAttribute('data-label', 'paid')
  await expect(page.locator('#labels li').last()).toHaveAttribute('data-label', 'language')
  await expect(page.locator('#language')).not.toBeChecked()
  await expect(page.locator('#style')).toHaveValue('emoji')
  await expect(page.locator('#preview .lp-badge')).toHaveCount(2)
  await page.locator('#language').check()
  await page.reload()
  await expect(page.locator('#preview [data-label=language]')).toHaveText('EN')
})
