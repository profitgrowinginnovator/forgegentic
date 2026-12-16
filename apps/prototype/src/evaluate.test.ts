import { describe, expect, it } from 'vitest'
import cases from '../../../contracts/v1/cases.json'
import { evaluate, parseWorkflow } from './evaluate'

describe('shared v1 contract', () => {
  it.each(cases)('$name matches the complete response', async ({ request, response }) => {
    expect(await evaluate(request)).toEqual(response)
  })

  it('accepts a prototype property name as an ordinary approval ID', async () => {
    const workflow = { steps: [{ id: 'constructor', kind: 'approval', dependsOn: [] }] }
    expect(await evaluate({ version: 1, workflow, decisions: {} })).toMatchObject({ status: 'waiting' })
  })

  it('rejects a line break in a step ID', async () => {
    const workflow = { steps: [{ id: 'task\n', kind: 'task', dependsOn: [] }] }
    expect(await evaluate({ version: 1, workflow, decisions: {} })).toEqual({
      version: 1, error: { code: 'INVALID_WORKFLOW' },
    })
  })
})

describe('workflow editor parsing', () => {
  it('detects escaped duplicate keys inside nested objects', () => {
    expect(parseWorkflow(String.raw`{"steps":[{"id":"a","\u0069d":"b"}]}`)).toEqual({ code: 'INVALID_REQUEST' })
  })

  it('gives malformed syntax precedence', () => {
    expect(parseWorkflow('{"steps":[],"steps":[],}')).toEqual({ code: 'INVALID_JSON' })
  })

  it('allows repeated member names in separate objects', () => {
    expect(parseWorkflow('{"steps":[{"id":"a"},{"id":"b"}]}')).toEqual({
      workflow: { steps: [{ id: 'a' }, { id: 'b' }] },
    })
  })
})
