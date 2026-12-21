import type { Label } from '../settings'

// The language row uses a globe. Thumbnails show the actual language code.
const paths: Record<Label, string> = {
  language: 'M18.5 10a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0ZM1.5 10h17M10 1.5c-5 4.4-5 12.6 0 17 5-4.4 5-12.6 0-17Z',
  ai: 'M8.5 3.5c.9 4.7 2.3 6.1 7 7-4.7.9-6.1 2.3-7 7-.9-4.7-2.3-6.1-7-7 4.7-.9 6.1-2.3 7-7ZM16 1.5v5M13.5 4h5',
  paid: 'M18.3 10a8.3 8.3 0 1 1-16.6 0 8.3 8.3 0 0 1 16.6 0ZM12.6 6.9C11.2 5.6 7.4 5.8 7.4 8c0 2.5 5.2 1.4 5.2 4 0 2-3.4 2.6-5.3 1.1M10 4.7V6M10 14v1.3',
  dubbed: 'M2 8v4M6 5v10M10 2v16M14 6v8M18 8v4',
  camera: 'M3.5 6h2L7.4 3h5.2l1.9 3h2a2 2 0 0 1 2 2v6.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM13.2 11a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 0 1 6.4 0Z',
}

export function labelIcon(key: Label) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 20 20')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', key === 'dubbed' ? '2' : '1.7')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('stroke-linecap', 'round')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', paths[key])
  svg.append(path)
  return svg
}
