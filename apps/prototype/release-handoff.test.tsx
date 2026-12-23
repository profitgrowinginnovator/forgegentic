import { expect, test } from 'vitest'
import { completedHandoff, type Handoff } from './src/ReleaseHandoff'

const pr = 'https://github.com/example/project/pull/1'
const receipt: Handoff = {
  status: 'released', prUrl: pr, revision: 'a'.repeat(40),
  evidence: 'https://github.com/example/project/actions/runs/10',
}

test('Operate requires matching release evidence', () => {
  expect(completedHandoff(receipt, pr)).toBe(receipt)
  expect(completedHandoff(receipt, pr + '2')).toBeUndefined()
  expect(completedHandoff({ ...receipt, revision: undefined }, pr)).toBeUndefined()
  expect(completedHandoff({ ...receipt, evidence: undefined }, pr)).toBeUndefined()
  expect(completedHandoff({ ...receipt, status: 'recorded' }, pr)?.status).toBe('recorded')
  const workflow = { ...receipt, status: 'workflow-succeeded', evidence: undefined }
  expect(completedHandoff(workflow, pr)).toBeUndefined()
  expect(completedHandoff({ ...workflow, runUrl: receipt.evidence }, pr)?.status).toBe('workflow-succeeded')
})

test.each(['waiting-merge', 'running', 'waiting-artifact', 'failed', 'release-blocked'])(
  '%s remains on Deploy even with a workflow URL', status => {
    expect(completedHandoff({ ...receipt, status, runUrl: receipt.evidence }, pr)).toBeUndefined()
  },
)

test('a release cannot bypass a local installation or rollback', () => {
  for (const status of ['installing', 'restarting', 'rolling-back', 'failed']) {
    expect(completedHandoff({ ...receipt, localDeployment: { status } }, pr)).toBeUndefined()
  }
})
