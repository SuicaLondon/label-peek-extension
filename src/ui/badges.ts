import css from './badges.css?inline'
import { labels, zh, type Preferences } from '../settings'
import type { Results } from '../providers/types'
import { labelIcon } from './icons'

let tooltip: HTMLElement | undefined
let hovered: HTMLElement | undefined
const signatures = new WeakMap<HTMLElement, string>()
const languageNames = new Intl.DisplayNames([zh ? 'zh-TW' : 'en'], { type: 'language' })

function hideTooltip() {
  tooltip?.remove()
  tooltip = hovered = undefined
}

// Hit-test the badges without taking pointer events away from the underlying card.
function hover(event: PointerEvent) {
  // A finger dragging across the page is scrolling, not hovering.
  if (event.pointerType === 'touch') return
  const host = event.currentTarget as HTMLElement
  const target = [...host.querySelectorAll<HTMLElement>('.lp-badge')].find(el => {
    const r = el.getBoundingClientRect()
    return event.clientX >= r.left && event.clientX < r.right && event.clientY >= r.top && event.clientY < r.bottom
  })
  if (target === hovered) return
  hideTooltip()
  if (!target) return
  hovered = target
  const rect = target.getBoundingClientRect()
  tooltip = document.createElement('div')
  tooltip.className = 'lp-tooltip'
  tooltip.role = 'tooltip'
  tooltip.textContent = target.getAttribute('aria-label')
  document.body.append(tooltip)
  tooltip.style.left = Math.max(4, Math.min(rect.left, innerWidth - tooltip.offsetWidth - 4)) + 'px'
  tooltip.style.top = (rect.top > tooltip.offsetHeight + 8 ? rect.top - tooltip.offsetHeight - 5 : rect.bottom + 5) + 'px'
}

// Titles, menus and durations that sites draw on top of the preview.
const overlays = [
  '.shortsLockupViewModelHostInlineMetadata .shortsLockupViewModelHostMetadataTitle',
  '.shortsLockupViewModelHostInlineMetadata .shortsLockupViewModelHostMetadataSubhead',
  '.shortsLockupViewModelHostInlineMetadataMenu', 'ytm-thumbnail-overlay-time-status-renderer',
].join(',')
const posts = 'article, [data-testid="tweet"]'
const gap = 4

function obstacles(host: HTMLElement, box: DOMRect) {
  const root = host.closest('ytm-shorts-lockup-view-model, [data-testid="card.wrapper"]') ?? host
  const found = [...root.querySelectorAll<HTMLElement>(overlays)]
  // X has no stable names for its captions. Any text over the picture counts.
  if (host.closest(posts)) {
    for (const el of root.querySelectorAll<HTMLElement>('*')) {
      if (el.closest('.lp-badges') || ![...el.childNodes].some(node => node.nodeType === 3 && node.nodeValue!.trim())) continue
      const parent = el.parentElement!
      const pill = parent !== host && host.contains(parent) && parent.offsetHeight <= 32
      found.push(pill ? parent : el)
    }
  }
  return found.map(el => el.getBoundingClientRect()).filter(r => r.width > 4 && r.height > 4 &&
    r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top)
}

// Move the row out of the way of site controls, starting from its chosen corner.
const offsets = new WeakMap<HTMLElement, { x: number; y: number }>()
function place(host: HTMLElement, row: HTMLElement) {
  const box = host.getBoundingClientRect()
  if (!box.width || !box.height) return
  const { position } = row.dataset
  const old = offsets.get(row) ?? { x: 0, y: 0 }
  const { width, height, left, top, right, bottom } = row.getBoundingClientRect()
  let x = position === 'top-right' ? right + old.x - width : left
  let y = position === 'bottom-left' ? bottom + old.y - height : top - old.y
  const start = { x, y }
  const others = obstacles(host, box)
  for (let pass = 0; pass < others.length; pass++) {
    const hit = others.find(r => x < r.right + gap && x + width > r.left - gap && y < r.bottom + gap && y + height > r.top - gap)
    if (!hit) break
    if (position === 'bottom-left') y = hit.top - gap - height
    else if (position === 'top-right' && hit.width < box.width / 2) x = hit.left - gap - width
    else y = hit.bottom + gap
  }
  // Stay in the corner when there is no free room inside the preview.
  if (y < box.top || y + height > box.bottom) y = start.y
  const next = { x: Math.abs(start.x - x), y: Math.abs(start.y - y) }
  if (next.x === old.x && next.y === old.y) return
  offsets.set(row, next)
  row.style.setProperty('--lp-x', next.x + 'px')
  row.style.setProperty('--lp-y', next.y + 'px')
}

export function clear(host: HTMLElement) {
  if (hovered && host.contains(hovered)) hideTooltip()
  host.querySelector(':scope > .lp-badges')?.remove()
  host.removeAttribute('data-lp-anchor')
  host.removeAttribute('data-lp-host')
  host.removeEventListener('pointermove', hover)
  host.removeEventListener('pointerleave', hideTooltip)
}

export function render(host: HTMLElement, prefs: Preferences, results: Results) {
  const visible = prefs.order.filter(key => prefs.enabled && prefs.labels.includes(key) && results[key])
  const compact = visible.length > 0 && host.clientWidth > 0 && host.clientWidth < 180
  const style = compact ? 'icon' : prefs.style
  const direction = compact ? 'horizontal' : prefs.direction
  const signature = [style, prefs.position, direction, compact, ...visible, visible.includes('language') && results.language].join('/')
  const current = host.querySelector<HTMLElement>(':scope > .lp-badges')
  if (!current && !visible.length) return
  if (current && signatures.get(current) === signature) {
    place(host, current)
    return
  }
  clear(host)
  if (!visible.length) return
  if (!document.getElementById('lp-styles')) {
    const style = document.createElement('style')
    style.id = 'lp-styles'
    style.textContent = css
    document.head.append(style)
    document.addEventListener('scroll', hideTooltip, true)
  }
  const row = document.createElement('span')
  row.className = 'lp-badges'
  signatures.set(row, signature)
  Object.assign(row.dataset, { position: prefs.position, direction, style })
  if (compact) row.classList.add('lp-compact')
  if (compact && host.clientWidth < 110 && host.closest(posts)) row.classList.add('lp-tiny')
  for (const key of visible) {
    const label = labels[key]
    const badge = document.createElement('span')
    badge.className = 'lp-badge'
    badge.dataset.label = key
    badge.setAttribute('aria-label', label.full)
    badge.role = 'img'
    if (style === 'icon-text') badge.append(labelIcon(key))
    if (key === 'language' && results.language) {
      const code = results.language.split('-')[0].toUpperCase()
      badge.append(code)
      badge.setAttribute('aria-label', label.full + ' · ' + (languageNames.of(results.language) ?? code))
    } else if (style === 'icon') badge.append(labelIcon(key))
    else if (style === 'emoji') badge.textContent = label.emoji
    else if (style === 'text' || style === 'icon-text') badge.append(label.short)
    else badge.textContent = label.emoji + ' ' + label.short
    row.append(badge)
  }
  if (getComputedStyle(host).position === 'static') host.setAttribute('data-lp-anchor', '')
  host.setAttribute('data-lp-host', '')
  host.append(row)
  place(host, row)
  host.addEventListener('pointermove', hover)
  host.addEventListener('pointerleave', hideTooltip)
}
