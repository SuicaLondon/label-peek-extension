import { videoId } from './youtube'
import { isMessagePath } from '../core/sites'

const wrapper = '[data-testid="card.wrapper"]'
// Signed-out X can render a linked preview image without a card wrapper.
const previewImage = 'img[src^="https://pbs.twimg.com/card_img/"]'
export const selector = wrapper + ', ' + previewImage

// X writes the addresses in a post's text. The linked site writes the text in its preview.
const previewParts = wrapper + ', [id$="-attachments"]'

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

// Signed-out X shows YouTube players as a button without a link. The ID is only
// known when the text of the same post still contains the video's address.
function matchPlayer(card: HTMLElement, button: HTMLElement) {
  const domains = /^(?:(?:www|m)\.)?(?:youtube\.com|youtu\.be)$/i
  if (![...button.querySelectorAll('div')].some(el => domains.test(el.textContent.trim()))) return null
  // X gives a post's text and attachments ids with the same prefix.
  const prefix = card.closest('[id$="-attachments"]')?.id.slice(0, -'attachments'.length)
  const text = prefix && document.getElementById(prefix + 'text')
  if (!text || text.closest(post) !== card.closest(post)) return null
  const ids = new Set<string>()
  for (const link of text.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    const values = [link.href, link.title, linkText(link).trim()]
    if (!values.some(value => /youtu\.?be/i.test(value))) continue
    const found = values.map(videoId).filter(id => id !== null)
    // An unreadable YouTube link could be the one that belongs to the player.
    if (!found.length) return null
    for (const id of found) ids.add(id)
  }
  const [id] = ids
  return ids.size === 1 && id && card.parentElement ? { id, host: card.parentElement } : null
}

export function match(card: HTMLElement) {
  if (!isPreview(card)) return null
  const button = card.matches(previewImage) && card.closest<HTMLElement>('button')
  if (button) return matchPlayer(card, button)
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
    const trusted: HTMLAnchorElement[] = []
    // Match the same short link within this post only. Never follow it.
    const owner = card.parentElement?.closest(scope)
    if (owner) {
      for (const link of owner.querySelectorAll<HTMLAnchorElement>('a[href]')) {
        if (link.closest(messages) || link.querySelector(messages)) continue
        if (link !== outer && link.href === href && !link.closest(previewParts) && link.closest(scope) === owner) trusted.push(link)
      }
    }
    const ids = new Set(links.map(link => videoId(link.dataset.expandedUrl ?? '')).filter(id => id !== null))
    for (const link of trusted) {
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
