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

import { lifecycleMutation } from './studio-lifecycle.mjs'
import { validateDiscovery } from './studio-verify.mjs'
import { wantsPreview } from './studio-screen-model.mjs'
import { studioCandidates } from './studio-candidate.mjs'

function sample() {
  const result = { requirements: Array(16).fill('Find records'), acceptance: Array(13).fill('Shows records'),
    assumptions: [], questions: ['Which records?'], screens: structuredClone(screens) }
  const idea = { id: 'reg', productId: 'p', title: 'New studio', answers: ['All'],
    description: 'I want to see a prototype before you start the actual build',
    discovery: { status: 'passed', runId: 'example', result } }
  const state = { products: [{ id: 'p' }], ideas: [idea] }
  return { result, idea, state }
}

test('large discovery results preserve the preview and wait for explicit approval', async () => {
  const { idea, result, state } = sample()
  expect(wantsPreview(idea)).toBe(true)
  validateDiscovery(result,true)
  generateInitialPrototype(state,idea)
  expect(idea.prototype.steps).toHaveLength(16)
  expect(idea.prototype.acceptance).toHaveLength(13)
  expect(idea.prototype.screens).toEqual(screens)
  expect(idea.prototype.decision).toBeUndefined()
  await expect(studioCandidates('/unused','/unused','{}').handle('candidate-start',state.products[0],idea,{})).rejects.toThrow(/Approve the current prototype/)
  const approval = { action:'decide-prototype', ideaId:idea.id, decision:'approve' }
  expect(() => lifecycleMutation(state,{...approval,digest:'older'})).toThrow(/changed/)
  lifecycleMutation(state,{...approval,digest:idea.prototype.digest})
  expect(idea.prototype.decision.status).toBe('approved')
})

test('a report alone cannot authorize a requested preview', () => {
  const { idea, result, state } = sample()
  delete result.screens
  validateDiscovery(result)
  expect(() => validateDiscovery(result,true)).toThrow(/prototype is missing/)
  generateInitialPrototype(state,idea)
  expect(() => lifecycleMutation(state,{action:'decide-prototype',ideaId:idea.id,digest:idea.prototype.digest,decision:'approve'})).toThrow(/interactive prototype/)
  expect(idea.prototype.decision).toBeUndefined()
})

test('discovery identifies entries beyond its bounds', () => {
  const { result } = sample()
  result.requirements = Array(48).fill('OK')
  validateDiscovery(result)
  result.requirements.push('extra')
  expect(() => validateDiscovery(result)).toThrow(/49 requirements.*48/)
  result.requirements = ['a'.repeat(501)]
  expect(() => validateDiscovery(result)).toThrow(/requirements.*500/)
})

test('only an unambiguous prototype wrapper can supply discovery screens', () => {
  const { result } = sample()
  const { screens, ...report } = result
  const nested = { ...report, prototype: { screens } }
  expect(validateDiscovery(nested, true)).toEqual(result)
  expect(validateDiscovery(nested, true, true)).toEqual(result)
  expect(validateDiscovery(result, true)).toEqual(result)
  expect(() => validateDiscovery(result, true, true)).toThrow()
  for (const invalid of [
    { ...nested, screens },
    { ...report, prototype: { screens, html: 'untrusted' } },
    { ...report, prototype: { screens: [] } },
    { ...nested, extra: 'ignored?' },
    { ...report, prototype: { screens: [{ ...screens[0], actions: [] }, screens[1]] } },
  ]) expect(() => validateDiscovery(invalid, true)).toThrow()
})

test('a release plan can be approved when interactive screens are explicitly declined', () => {
  const { idea, result, state } = sample()
  idea.description = 'See attached zip'
  idea.additionalInstructions = 'A connected interactive prototype is not required; a release plan and proposed README preview are sufficient.'
  delete result.screens
  expect(wantsPreview(idea)).toBe(false)
  generateInitialPrototype(state, idea)
  lifecycleMutation(state, { action: 'decide-prototype', ideaId: idea.id, digest: idea.prototype.digest, decision: 'approve' })
  expect(idea.prototype.decision.status).toBe('approved')
})

test('declining one preview preserves a separate request in the same answer', () => {
  expect(wantsPreview({ answers: ['No connected prototype needed. Show me a preview of checkout.'] })).toBe(true)
  expect(wantsPreview({ answers: ['An interactive mock-up isn’t necessary.'] })).toBe(false)
})
