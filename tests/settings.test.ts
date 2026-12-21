import { expect, it, vi } from 'vitest'
import { defaults, load, save } from '../src/settings'

vi.mock('../src/webext', () => {
  const data: Record<string, unknown> = {}
  return { webext: { storage: { local: {
    async get(key: string) { return { [key]: structuredClone(data[key]) } },
    async set(values: Record<string, unknown>) { Object.assign(data, structuredClone(values)) },
  } } } }
})

it('defaults to icons with text on both sites', async () => {
  expect((await load('youtube')).style).toBe('icon-text')
  expect((await load('x')).style).toBe('icon-text')
})

it('saves site opt-in, selected labels, order and appearance independently', async () => {
  expect((await load('youtube')).enabled).toBe(true)
  expect((await load('x')).enabled).toBe(false)
  const x = defaults('x')
  x.enabled = true
  x.style = 'text'
  x.labels = ['paid']
  x.order.reverse()
  await save('x', x)
  expect(await load('youtube')).toEqual(defaults('youtube'))
  await save('youtube', { ...defaults('youtube'), enabled: false, labels: ['ai'] })
  expect(await load('x')).toEqual(x)
  expect((await load('youtube')).labels).toEqual(['ai'])
})
