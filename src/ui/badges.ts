import css from './badges.css?inline'
import { labels, zh, type Preferences } from '../settings'
import type { Results } from '../providers/types'
import { labelIcon } from './icons'

let tooltip: HTMLElement | undefined
let hovered: HTMLElement | undefined
let pointer = { x: -1, y: -1 }
const signatures = new WeakMap<HTMLElement, string>()
const languageNames = new Intl.DisplayNames([zh ? 'zh-TW' : 'en'], { type: 'language' })

function hideTooltip() {
  tooltip?.remove()
  tooltip = hovered = undefined
}

function hover(event: PointerEvent) {
  const host = event.currentTarget as HTMLElement
  const leaving = event.type === 'pointerleave'
  if (leaving && hovered && host.contains(hovered)) hideTooltip()
  // A finger dragging across the page is scrolling, not hovering.
  if (event.pointerType === 'touch') return
  pointer = { x: event.clientX, y: event.clientY }
  if (!leaving) explain(host)
  // Look again once YouTube has moved its picture along with the mouse.
  if (host === covering?.preview) requestAnimationFrame(giveWay)
}

// Hit-test the badges without taking pointer events away from the underlying card.
function explain(host: HTMLElement) {
  const target = [...host.querySelectorAll<HTMLElement>('.lp-badges:not(.lp-hidden) > .lp-badge')].find(el => {
    const r = el.getBoundingClientRect()
    return pointer.x >= r.left && pointer.x < r.right && pointer.y >= r.top && pointer.y < r.bottom
  })
  if (target === hovered) return
  hideTooltip()
  if (!target) return
  hovered = target
  tooltip = document.createElement('div')
  tooltip.className = 'lp-tooltip'
  tooltip.role = 'tooltip'
  tooltip.textContent = target.getAttribute('aria-label')
  document.body.append(tooltip)
  point(tooltip, target)
}

// The tooltip goes above its badge, or below it when YouTube shows something there, such as New.
function point(tooltip: HTMLElement, badge: HTMLElement) {
  const { left, top, bottom } = badge.getBoundingClientRect()
  const { offsetWidth: width, offsetHeight: height } = tooltip
  const x = Math.max(4, Math.min(left, innerWidth - width - 4))
  const y = top - height - 5
  const others = [badge.closest('[data-lp-host]'), covering?.row.parentElement].flatMap(host => boxes(host, controls))
  const free = y > 3 && !others.some(r => overlap(r, { left: x, right: x + width, top: y, bottom: y + height }))
  tooltip.style.left = x + 'px'
  tooltip.style.top = (free ? y : bottom + 5) + 'px'
}

type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>
const overlap = (a: Box, b: Box, by = 0) => a.left < b.right + by && a.right > b.left - by && a.top < b.bottom + by && a.bottom > b.top - by

// Titles, menus and durations that sites draw on top of the preview. New only counts on phones,
// where badges that make room for the menu could end up on it. Elsewhere the styles handle New.
const overlays = [
  '.shortsLockupViewModelHostInlineMetadata .shortsLockupViewModelHostMetadataTitle',
  '.shortsLockupViewModelHostInlineMetadata .shortsLockupViewModelHostMetadataSubhead',
  '.shortsLockupViewModelHostInlineMetadata ~ .shortsLockupViewModelHostBadge',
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
  return found.map(el => el.getBoundingClientRect()).filter(r => r.width > 4 && r.height > 4 && overlap(r, box))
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
  // A menu can be in the way twice, beside the row and again after it moved below New.
  for (let pass = 0; pass < others.length * 2; pass++) {
    const hit = others.find(r => overlap(r, { left: x, right: x + width, top: y, bottom: y + height }, gap))
    if (!hit) break
    if (position === 'bottom-left') y = hit.top - gap - height
    // Stay beside a menu. If New leaves too little room there, go below both.
    else if (position === 'top-right' && y === start.y && hit.left > box.left + box.width / 2) x = hit.left - gap - width
    else {
      x = start.x
      y = hit.bottom + gap
    }
  }
  // Stay in the corner when there is no free room inside the preview.
  if (y < box.top || y + height > box.bottom) y = start.y
  const next = { x: Math.abs(start.x - x), y: Math.abs(start.y - y) }
  if (next.x === old.x && next.y === old.y) return
  offsets.set(row, next)
  row.style.setProperty('--lp-x', next.x + 'px')
  row.style.setProperty('--lp-y', next.y + 'px')
}

function attach(host: HTMLElement, row: HTMLElement) {
  if (getComputedStyle(host).position === 'static') host.setAttribute('data-lp-anchor', '')
  host.setAttribute('data-lp-host', '')
  host.append(row)
  host.addEventListener('pointermove', hover)
  host.addEventListener('pointerleave', hover)
}

export function clear(host: HTMLElement) {
  if (covering?.row.parentElement === host) cover()
  if (hovered && host.contains(hovered)) hideTooltip()
  host.querySelector(':scope > .lp-badges')?.remove()
  host.removeAttribute('data-lp-anchor')
  host.removeAttribute('data-lp-host')
  host.removeEventListener('pointermove', hover)
  host.removeEventListener('pointerleave', hover)
}

// What YouTube draws on a video: New, the time, buttons, progress bar, captions and promotion notice.
const controls = 'badge-shape, button, yt-progress-bar, .caption-window, .ytmPaidContentOverlayLink'
const boxes = (host: Element | null | undefined, selector: string) =>
  [...host?.querySelectorAll(selector) ?? []].map(el => el.getBoundingClientRect()).filter(r => r.width > 4)

// Step around the controls, and never step back while the preview plays. Captions come and go,
// and badges that keep jumping are hard to read.
function dodge(preview: HTMLElement, row: HTMLElement) {
  const box = preview.getBoundingClientRect()
  const { position, direction } = row.dataset
  const up = position === 'bottom-left'
  const badges = [...row.children] as HTMLElement[]
  const others = boxes(preview, controls)
  const shift = (name: string, by: number) => row.style.setProperty(name, parseFloat(row.style.getPropertyValue(name) || '0') + by + 'px')
  for (let pass = 0; pass < 10; pass++) {
    const r = row.getBoundingClientRect()
    const hit = others.find(other => overlap(r, other, gap))
    if (!hit) return
    const before = row.style.cssText
    const room = (up ? r.bottom - hit.bottom : hit.top - r.top) - gap
    // YouTube's buttons stand on the right. Stay beside them. Wrap a column before anything in its way.
    if (hit.left > box.left + box.width / 2) {
      if (position === 'top-right') shift('--lp-x', r.right - hit.left + gap)
      else row.style.maxWidth = hit.left - gap - r.left + 'px'
    } else if (direction === 'vertical' && room >= badges[0].offsetHeight) row.style.maxHeight = room + 'px'
    else shift('--lp-y', up ? r.bottom - hit.top + gap : hit.bottom - r.top + gap)
    // A very small preview may have no free room left.
    const lost = badges.some(badge => {
      const b = badge.getBoundingClientRect()
      return overlap(b, hit) || b.left < box.left || b.right > box.right || b.top < box.top || b.bottom > box.bottom
    })
    if (lost || row.offsetHeight < badges[0].offsetHeight) {
      row.style.cssText = before
      others.splice(others.indexOf(hit), 1)
    }
  }
}

// YouTube plays previews in a layer above the cards, out of reach of their badges.
// A copy on the preview stands in for the badges of the card below.
let covering: { preview: HTMLElement; row: HTMLElement; copy: HTMLElement } | undefined

export function cover(next?: { preview: HTMLElement; host: HTMLElement }) {
  const preview = next?.preview
  const row = next?.host.querySelector<HTMLElement>(':scope > .lp-badges')
  if (covering && (covering.row !== row || covering.copy.parentElement !== preview)) {
    const old = covering
    covering = undefined
    old.row.classList.remove('lp-hidden')
    clear(old.preview)
  }
  if (!preview || !row) return
  if (!covering) {
    const copy = row.cloneNode(true) as HTMLElement
    covering = { preview, row, copy }
    row.classList.add('lp-hidden')
    attach(preview, copy)
    // Shorts give badges in this corner more width than other videos.
    if (row.dataset.position === 'bottom-left') copy.style.maxWidth = getComputedStyle(row).maxWidth
    // Start exactly where the badges already are, such as below a New badge.
    const from = row.getBoundingClientRect()
    const to = copy.getBoundingClientRect()
    copy.style.translate = `${from.left - to.left}px ${from.top - to.top}px`
    // The mouse may rest on a badge that the preview has just covered.
    explain(preview)
  }
  dodge(preview, covering.copy)
  giveWay()
  if (tooltip && hovered && preview.contains(hovered)) point(tooltip, hovered)
}

// While its progress bar is in use, YouTube shows a picture with a time. Hide the badges under it.
function giveWay() {
  if (!covering) return
  const r = covering.copy.getBoundingClientRect()
  const pictures = boxes(covering.preview, '.ytPlayerStoryboardHost, .ytPlayerStoryboardMetadata, .ytBigboardStoryboardHost')
  covering.copy.classList.toggle('lp-hidden', pictures.some(picture => overlap(picture, r)))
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
  attach(host, row)
  place(host, row)
}
