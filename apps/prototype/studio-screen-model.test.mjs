import { expect, test } from 'vitest'
import { checkScreens } from './studio-screen-model.mjs'
import { generateInitialPrototype } from './studio-lifecycle.mjs'
import { validateDraft } from './studio-generated-preview.mjs'

const screens = [
  { title: 'New contact', detail: 'Enter a name', fields: ['Name'], actions: [{ label: 'Save', next: 1 }] },
  { title: 'Saved', detail: 'Your contact was added', actions: [] },
]
test('screen actions are local, bounded and reachable', () => {
  expect(checkScreens(screens)).toEqual(screens)
  for (const actions of [[], [{ label: 'Open', next: -1 }], [{ label: 'Open', next: 1, url: 'https://example.org' }]]) {
    expect(() => checkScreens([{ ...screens[0], actions }, screens[1]])).toThrow()
  }
})
test('changing the screen model invalidates approval identity', () => {
  const idea = { id: 'example', productId: 'p', title: 'New form', description: 'Build a UI',
    discovery: { status: 'passed', runId: 'run', result: { requirements: ['Save'], questions: [], acceptance: ['Saved'], screens: structuredClone(screens) } } }
  generateInitialPrototype({ products: [{ id: 'p' }], ideas: [idea] }, idea)
  validateDraft(idea.id, idea.prototype)
  idea.prototype.screens[0].actions[0].label = 'Changed'
  expect(() => validateDraft(idea.id, idea.prototype)).toThrow()
})
