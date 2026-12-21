import { expect, test } from 'vitest'
import { generateInitialPrototype } from './studio-lifecycle.mjs'
import { validateDraft } from './studio-generated-preview.mjs'

function fixture(questions = []) {
  const idea = { id: 'idea', productId: 'workspace', title: 'Idea', description: 'Describe a new idea.',
    discovery: { status: 'passed', runId: 'discovery', result: {
      questions, requirements: ['Record the idea'], acceptance: ['The idea is visible'],
    } } }
  return { idea, state: { products: [{ id: 'workspace' }], ideas: [idea] } }
}

test('completed discovery creates one frozen prototype without another action', () => {
  const { idea, state } = fixture()
  generateInitialPrototype(state, idea)
  expect(idea.prototype.source).toBe(idea.discovery.runId)
  expect(idea.prototype.revision).toBe(1)
  expect(() => validateDraft(idea.id, idea.prototype)).not.toThrow()
  const original = idea.prototype
  generateInitialPrototype(state, idea)
  expect(idea.prototype).toBe(original)
})

test('required answers gate initial generation and are included in the revision', () => {
  const { idea, state } = fixture(['What files?'])
  generateInitialPrototype(state, idea)
  expect(idea.prototype).toBeUndefined()
  idea.answers = ['Markdown and PDF']
  generateInitialPrototype(state, idea)
  expect(idea.prototype.clarifications).toEqual([{ question: 'What files?', answer: 'Markdown and PDF' }])
})
