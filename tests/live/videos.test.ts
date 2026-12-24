import { expect, test } from 'vitest'
import { groups, type Group } from '../../src/providers/types'
import videos from './videos.json'

const lookups: Record<Group, string> = { disclosure: 'next', player: 'player' }

test('the live test has a video for every label, with the lookup that finds it', () => {
  const needed = Object.entries(lookups).flatMap(([group, lookup]) => groups[group as Group].map(label => `${label}: ${lookup}`))
  expect(videos.map(({ label, lookup }) => `${label}: ${lookup}`).sort()).toEqual(needed.sort())
})
