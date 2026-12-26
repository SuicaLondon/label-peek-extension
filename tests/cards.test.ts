// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import * as youtube from '../src/content/youtube'
import * as twitter from '../src/content/twitter'

const id = '-testVid_01'
const other = 'testVideo02'
const url = 'https://youtu.be/' + id

function render(html: string, selector: string) {
  document.body.innerHTML = html
  const card = document.querySelector<HTMLElement>(selector)
  if (!card) throw new Error('No preview found for ' + selector)
  return card
}

afterEach(() => {
  document.body.replaceChildren()
  history.replaceState(null, '', '/')
})

describe('YouTube video URLs', () => {
  it.each([
    url, 'youtu.be/' + id, 'https://www.youtube.com/watch?t=8&v=' + id,
    'https://m.youtube.com/shorts/' + id, 'https://youtube.com/live/' + id + '?si=abc',
    'https://music.youtube.com/watch?v=' + id, 'https://www.youtube-nocookie.com/embed/' + id,
  ])('reads the video ID from %s', value => expect(youtube.videoId(value)).toBe(id))

  it.each([
    url + 'x', url + '…', url + '/extra', url + '?si=…', 'youtu.be/testVideo0',
    'https://youtube.com.evil.test/watch?v=' + id, 'https://fake.youtube.com/watch?v=' + id,
    'https://evil.test@youtube.com/watch?v=' + id, 'https://youtube.com/watch?v=' + id + '&v=' + other,
    'https://youtube.com/playlist?list=' + id, 'https://youtube.com/@user?v=' + id,
    'https://x.com/watch?v=' + id, 'https://t.co/abc', 'invalid',
  ])('rejects %s', value => expect(youtube.videoId(value)).toBeNull())
})

describe('YouTube video cards', () => {
  it.each([
    '<a class="ytLockupViewModelContentImage" href="/watch?v=' + id + '&list=RD' + id + '&start_radio=1"></a>',
    '<a class="shortsLockupViewModelHostEndpoint" href="/shorts/' + id + '"></a>',
    '<a class="yt-lockup-view-model-wiz__content-image" href="/live/' + id + '"></a>',
    '<ytd-playlist-video-renderer><a id="thumbnail" href="/watch?v=' + id + '&list=WL"></a></ytd-playlist-video-renderer>',
    '<a class="media-item-thumbnail-container" href="/watch?v=' + id + '&pp=abc"></a>',
    '<a class="YtmCompactMediaItemImage" href="/watch?v=' + id + '&list=PL1&index=2"></a>',
    '<ytm-channel-featured-video-renderer><a href="/watch?v=' + id + '"><ytm-thumbnail-cover></ytm-thumbnail-cover></a></ytm-channel-featured-video-renderer>',
  ])('matches an individual video in %s', html => {
    const card = render(html, youtube.selector)
    expect(youtube.match(card)).toEqual({ id, host: card })
  })

  it('uses the thumbnail inside a playlist panel row', () => {
    const card = render('<ytd-playlist-panel-video-renderer><a id="wc-endpoint" href="/watch?v=' + id + '"><ytd-thumbnail></ytd-thumbnail></a></ytd-playlist-panel-video-renderer>', youtube.selector)
    expect(youtube.match(card)?.host).toBe(card.firstElementChild)
  })

  it.each(['ytd-ad-slot-renderer', 'ytd-radio-renderer', 'ytd-grid-playlist-renderer'])('skips %s', tag => {
    const card = render('<' + tag + '><a id="thumbnail" href="/watch?v=' + id + '"></a></' + tag + '>', youtube.selector)
    expect(youtube.match(card)).toBeNull()
  })

  it.each(['ad-slot-renderer', 'ytm-promoted-sparkles-web-renderer', 'ytm-compact-radio-renderer'])('skips %s on mobile', tag => {
    const card = render('<' + tag + '><a class="media-item-thumbnail-container" href="/watch?v=' + id + '"></a></' + tag + '>', youtube.selector)
    expect(youtube.match(card)).toBeNull()
  })

  it('leaves the title link under a Short alone', () => {
    document.body.innerHTML = '<a class="shortsLockupViewModelHostEndpoint reel-item-endpoint" href="/shorts/' + id + '"></a>' +
      '<a class="shortsLockupViewModelHostEndpoint shortsLockupViewModelHostOutsideMetadataEndpoint" href="/shorts/' + id + '"></a>'
    expect(document.querySelectorAll(youtube.selector)).toHaveLength(1)
  })

  it('stops matching a recycled anchor when it becomes a collection cover', () => {
    const card = render('<a id="thumbnail" href="/watch?v=' + id + '&list=RD' + id + '"></a>', youtube.selector)
    expect(youtube.match(card)?.id).toBe(id)
    card.append(document.createElement('yt-collection-thumbnail-view-model'))
    expect(youtube.match(card)).toBeNull()
  })
})

describe('X link previews', () => {
  const direct = '<div data-testid="card.wrapper"><a href="' + url + '"><div data-testid="card.layoutLarge.media"></div></a></div>'
  const short = '<div data-testid="card.wrapper"><a href="https://t.co/a"><img alt="YouTube"></a></div>'
  const expanded = '<a href="https://t.co/a" title="' + url + '">youtu.be/-te…</a>'
  const imageLink = '<a href="https://t.co/a"><div><img src="https://pbs.twimg.com/card_img/123/cover"></div></a>'

  it('matches a signed-out preview with a corresponding short link and clears a recycled image', () => {
    const image = render('<article>' + expanded + imageLink + '</article>', twitter.selector)
    expect(twitter.match(image)).toEqual({ id, host: image.closest('a') })
    image.setAttribute('src', 'https://pbs.twimg.com/media/photo')
    expect(twitter.match(image)).toBeNull()
  })

  it('handles a nested card image only once and skips private or unresolved images', () => {
    const card = render('<article>' + expanded + '<div data-testid="card.wrapper">' + imageLink + '</div></article>', twitter.selector)
    expect(twitter.match(card)?.id).toBe(id)
    expect(twitter.match(card.querySelector('img')!)).toBeNull()
    expect(twitter.match(render('<article>' + imageLink + '</article>', twitter.selector))).toBeNull()
    expect(twitter.match(render('<article>' + expanded + '<div data-testid="DMDrawer">' + imageLink + '</div></article>', twitter.selector))).toBeNull()
  })

  it('uses a direct link and anchors the badge to the preview media', () => {
    const card = render('<article>' + direct + '</article>', twitter.selector)
    expect(twitter.match(card)).toEqual({ id, host: card.querySelector('div') })
  })

  it('matches only the same short link on the same post, even in replies', () => {
    const card = render('<article><a href="https://t.co/b">youtu.be/' + other + '</a>' + expanded + short + '</article>', twitter.selector)
    expect(twitter.match(card)).toEqual({ id, host: card })
    card.querySelector('a')!.href = 'https://t.co/b'
    expect(twitter.match(card)?.id).toBe(other)
  })

  it.each(['…', '...'])('reads a complete URL split into spans before a decorative %s', dots => {
    const link = '<a href="https://t.co/a"><span aria-hidden="true">https://www.</span>youtube.com/watch?v=' +
      id.slice(0, 6) + '<span aria-hidden="true">' + id.slice(6) + '</span><span aria-hidden="true">' + dots + '</span></a>'
    const card = render('<article>' + link + short + '</article>', twitter.selector)
    expect(twitter.match(card)?.id).toBe(id)
  })

  it('keeps the hidden URL tail after a separate display ellipsis', () => {
    const link = '<a href="https://t.co/a">youtube.com/watch?v=' + id.slice(0, 6) +
      '<span aria-hidden="true">…</span><span aria-hidden="true">' + id.slice(6) + '</span></a>'
    const card = render('<article>' + link + short + '</article>', twitter.selector)
    expect(twitter.match(card)?.id).toBe(id)
  })

  it.each([
    '<article>' + short + '</article><article>' + expanded + '</article>',
    '<article>' + expanded + '<div data-testid="quoteTweet">' + short + '</div></article>',
    '<article>' + short + '<div role="link">' + expanded + '</div></article>',
    '<article>' + short + expanded + '<a href="https://t.co/a">youtu.be/' + other + '</a></article>',
    '<article>' + short + '<a href="https://t.co/a">youtu.be/testVideo0…</a></article>',
    '<article>' + short + '<a href="https://t.co/a">youtube.com/watch?v=testVi<span>...</span></a></article>',
    '<article>' + short + '<a href="https://t.co/a">youtube.com/watch?v=testVi…deo02</a></article>',
    '<article>' + short + expanded + '<a href="https://t.co/a">youtube.com/watch?v=' + other + '<span>…</span></a></article>',
    '<article>' + short + '<a href="https://t.co/b">' + url + '</a></article>',
    '<article>' + short + '</article>',
  ])('skips ambiguous, truncated and unrelated links in %s', html => {
    expect(twitter.match(render(html, twitter.selector))).toBeNull()
  })

  it.each(['/messages', '/messages/123', '/i/chat/123', '/%6dessages/123', '/i%2Fchat/123', '/dm/1', '/%FF'])('excludes messages on %s', path => {
    history.replaceState(null, '', path)
    expect(twitter.match(render('<article>' + direct + '</article>', twitter.selector))).toBeNull()
  })

  it.each(['DMDrawer', 'messageEntry', 'xchatEmbedRoute'])('excludes the %s panel on public pages', name => {
    const card = render('<div data-testid="' + name + '"><article>' + direct + '</article></div>', twitter.selector)
    expect(twitter.match(card)).toBeNull()
  })

  it('never expands a public short link from a private message in the same post', () => {
    const drawer = '<div data-testid="DMDrawer">' + expanded + '</div>'
    expect(twitter.match(render('<article>' + short + drawer + '</article>', twitter.selector))).toBeNull()
    const nested = '<a href="https://t.co/a"><span data-testid="chatMessage">' + url + '</span></a>'
    expect(twitter.match(render('<article>' + short + nested + '</article>', twitter.selector))).toBeNull()
  })

  // A site chooses its own preview title, so the title can name any video.
  it.each([
    ['a title', '<article><div data-testid="card.wrapper"><a href="https://t.co/a">youtu.be/' + id + '</a></div></article>'],
    ['a label', '<article><div data-testid="card.wrapper"><a href="https://t.co/a" aria-label="youtu.be/' + id + '"></a></div></article>'],
    ['a title beside a link to another site', '<article><a href="https://t.co/a">example.com/page</a><div data-testid="card.wrapper"><a href="https://t.co/a">youtu.be/' + id + '</a></div></article>'],
    ['a signed-out title', '<article><div id="_r_1_-attachments">' + imageLink + '<a href="https://t.co/a">youtu.be/' + id + '</a></div></article>'],
    ['a signed-out image link', '<article>' + imageLink.replace('</a>', 'youtu.be/' + id + '</a>') + '</article>'],
  ])('does not trust %s inside the preview', (_name, html) => {
    expect(twitter.match(render(html, twitter.selector))).toBeNull()
  })

  it('keeps matching an expanded URL after badges add text to its media', () => {
    const link = '<a href="https://t.co/a" data-expanded-url="' + url + '"><span data-testid="card.media"></span></a>'
    const card = render('<article><div data-testid="card.wrapper">' + link + '</div></article>', twitter.selector)
    const matched = twitter.match(card)!
    expect(matched.id).toBe(id)
    matched.host.innerHTML = '<span class="lp-badges">Paid EN</span>'
    expect(twitter.match(card)).toEqual(matched)
  })
})

describe('signed-out X players', () => {
  const player = (text: string, domain = 'youtube.com') => '<article><div id="_r_1_-text">' + text + '</div>' +
    '<div id="_r_1_-attachments"><button aria-label="Play Clip"><div class="media">' +
    '<img src="https://pbs.twimg.com/card_img/1/a"></div><div><div>' + domain + '</div><div>Clip</div></div></button></div></article>'
  const link = (video: string) => '<a href="https://t.co/a" title="https://youtu.be/' + video + '">youtu.be/' + video + '</a>'

  it('uses the only YouTube address in the text of the same post', () => {
    const card = render(player(link(id) + '<a href="/someone">@someone</a>'), twitter.selector)
    expect(twitter.match(card)).toEqual({ id, host: document.querySelector('.media') })
  })

  it.each([
    ['no address', player('New video')],
    ['two videos', player(link(id) + link(other))],
    ['a truncated address', player(link(id) + '<a href="https://t.co/b">youtube.com/watch?v=test…</a>')],
    ['another site', player(link(id), 'ted.com')],
    ['an address in a different post', '<article><div id="_r_2_-text">' + link(id) + '</div></article>' + player('')],
  ])('skips a player with %s', (_name, html) => {
    expect(twitter.match(render(html, twitter.selector))).toBeNull()
  })
})
