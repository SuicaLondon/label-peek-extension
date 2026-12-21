import { videoId } from './youtube'
import { isMessagePath } from '../core/sites'

const wrapper = '[data-testid="card.wrapper"]'
// Signed-out X can render a linked preview image without a card wrapper.
const previewImage = 'img[src^="https://pbs.twimg.com/card_img/"]'
export const selector = wrapper + ', ' + previewImage

const messages = [
  '[data-testid^="dm" i]', '[data-testid^="message" i]', '[data-testid="conversation"]',
  '[data-testid^="chat" i]', '[data-testid^="xchat" i]', '[data-testid^="directMessage" i]',
].join(',')

// A quoted post can be a nested article or a link-shaped block inside the outer post.
const post = 'article, [data-testid="tweet"]'
const scope = post + ', [data-testid="quoteTweet"], div[role="link"]'

function linkText(link: HTMLAnchorElement) {
  if (!link.querySelector('.lp-badges, span[aria-hidden="true"]')) return link.textContent
  const text = document.createTreeWalker(link, NodeFilter.SHOW_TEXT)
  let value = ''
  while (text.nextNode()) {
    const parent = text.currentNode.parentElement
    if (parent?.closest('.lp-badges')) continue
    const part = text.currentNode.textContent
    if ((part === '…' || part === '...') && parent?.matches('span[aria-hidden="true"]')) continue
    value += part
  }
  return value
}

export function isPreview(card: HTMLElement) {
  if (isMessagePath(location.pathname)) return false
  if (!card.closest(post) || card.closest(messages) || card.querySelector(messages)) return false
  return card.matches(wrapper) || (card.matches(previewImage) && !card.closest(wrapper))
}

export function match(card: HTMLElement) {
  if (!isPreview(card)) return null
  const links = [...card.querySelectorAll<HTMLAnchorElement>('a[href]')]
  const outer = card.closest<HTMLAnchorElement>('a[href]')
  if (outer) {
    if (outer.querySelector(messages)) return null
    links.push(outer)
  }
  const targets = new Set(links.map(link => link.href))
  if (targets.size !== 1) return null

  const href = links[0].href
  let id = videoId(href)
  if (!id && /^https:\/\/t\.co\/[\w-]+$/.test(href)) {
    // Match the same short link within this post only. Never follow it.
    const owner = card.parentElement?.closest(scope)
    if (owner) {
      for (const link of owner.querySelectorAll<HTMLAnchorElement>('a[href]')) {
        if (link.closest(messages) || link.querySelector(messages)) continue
        if (link !== outer && link.href === href && !link.closest(wrapper) && link.closest(scope) === owner) links.push(link)
      }
    }
    const ids = new Set<string>()
    for (const link of links) {
      // X can keep the full URL in hidden spans and append a display ellipsis.
      // Only normalize the displayed text. videoId still requires all 11 characters.
      const displayed = linkText(link).trim().replace(/(?:…|\.{3})$/, '')
      for (const value of [link.dataset.expandedUrl, link.title, link.getAttribute('aria-label'), displayed]) {
        const candidate = value && videoId(value)
        if (candidate) ids.add(candidate)
      }
    }
    if (ids.size !== 1) return null
    id = [...ids][0]
  }

  const host = card.matches(previewImage) ? outer : card.querySelector<HTMLElement>('[data-testid$=".media"]') ?? card
  return id && host ? { id, host } : null
}
