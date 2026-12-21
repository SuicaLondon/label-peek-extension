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

export function clear(host: HTMLElement) {
  if (hovered && host.contains(hovered)) hideTooltip()
  host.querySelector(':scope > .lp-badges')?.remove()
  host.removeAttribute('data-lp-anchor')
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
  if ((!current && !visible.length) || (current && signatures.get(current) === signature)) return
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
  host.append(row)
  host.addEventListener('pointermove', hover)
  host.addEventListener('pointerleave', hideTooltip)
}
