import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { githubDeployApproval, studioDeployApprovals } from './studio-deploy-approval.mjs'

const repository = 'https://github.com/example/project'
const target = { repository, pr: repository + '/pull/11', commit: 'a'.repeat(64), base: 'main', baseCommit: 'b'.repeat(64) }

async function fixture(remainsApproved) {
  const root = await mkdtemp(join(tmpdir(), 'forgegentic-deploy-approval-'))
  const pr = { url: target.pr, state: 'OPEN', isDraft: true, headRefOid: target.commit, baseRefName: target.base,
    baseRefOid: target.baseCommit, mergeStateStatus: 'CLEAN', statusCheckRollup: [] }
  const provider = {
    inspect: vi.fn(async () => ({ ...pr })),
    ready: vi.fn(async () => { pr.isDraft = false }),
    merge: vi.fn(async () => ({ merged: true })),
  }
  const service = studioDeployApprovals(root, provider, remainsApproved)
  onTestFinished(async () => { service.close(); await rm(root, { recursive: true, force: true }) })
  const waitFor = status => vi.waitFor(async () => expect((await service.status(target))?.status).toBe(status))
  return { pr, provider, service, waitFor }
}

test('a single approval makes a draft ready and waits for checks and reviews before merging', async () => {
  const { pr, provider, service, waitFor } = await fixture()
  await service.approve(target)
  await waitFor('waiting-ready')
  expect(provider.ready).toHaveBeenCalledOnce()
  await service.reconcile()
  await waitFor('waiting-checks')
  expect(provider.merge).not.toHaveBeenCalled()
  pr.statusCheckRollup = [{ status: 'COMPLETED', conclusion: 'SUCCESS' }]
  pr.reviewDecision = 'REVIEW_REQUIRED'
  await service.reconcile()
  await waitFor('waiting-review')
  expect(provider.merge).not.toHaveBeenCalled()
  pr.reviewDecision = 'APPROVED'
  await service.reconcile()
  await waitFor('merged')
  expect(provider.merge).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ commit: target.commit }))
  await service.reconcile()
  expect(provider.merge).toHaveBeenCalledOnce()
})

test.each([['headRefOid', 'commit-changed'], ['baseRefOid', 'base-changed']])('rejects changed %s after approval', async (field, status) => {
  const { pr, provider, service, waitFor } = await fixture()
  await service.approve(target)
  await waitFor('waiting-ready')
  pr[field] = 'c'.repeat(64)
  await service.reconcile()
  await waitFor(status)
  expect(provider.merge).not.toHaveBeenCalled()
})

test('cancels a pending approval if the idea is stopped', async () => {
  let approved = true
  const { provider, service, waitFor } = await fixture(async () => approved)
  await service.approve(target)
  await waitFor('waiting-ready')
  approved = false
  await service.reconcile()
  await waitFor('cancelled')
  expect(provider.merge).not.toHaveBeenCalled()
})

test('the GitHub merge request includes the approved head SHA', async () => {
  const command = vi.fn(async args => args.includes('PUT') ? { merged: true } : { allow_squash_merge: true })
  await githubDeployApproval(command).merge(target)
  expect(command).toHaveBeenLastCalledWith(['api', '--hostname', 'github.com', '--method', 'PUT',
    'repos/example/project/pulls/11/merge', '-f', 'sha=' + target.commit, '-f', 'merge_method=squash'])
})
