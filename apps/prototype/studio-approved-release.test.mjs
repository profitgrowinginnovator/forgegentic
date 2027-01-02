import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { studioApprovedReleases } from './studio-approved-release.mjs'
import { releaseIntent } from './studio-release-handoff.mjs'

const repository = 'https://github.com/example/project'
const target = { repository, pr: repository + '/pull/11', commit: 'a'.repeat(64), baseCommit: 'b'.repeat(64),
  base: 'main', ideaId: 'idea', productId: 'workspace' }
const revision = 'c'.repeat(64)
const intent = { mode: 'patch', profileKey: 'profile', token: 'reviewed', tag: 'v0.3.5', version: '0.3.5' }

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'forgegentic-approved-release-'))
  const state = { merge: 'waiting-checks', matches: true, view: {
    status: 'version-bump', revision, profileRevision: revision, profileKey: intent.profileKey,
    nextVersion: intent.version, nextTag: intent.tag, token: 'release-token',
  } }
  const merges = { status: async () => ({ status: state.merge }), approve: vi.fn() }
  const versions = { status: async () => undefined, approve: vi.fn(async () => {}) }
  const handoff = vi.fn(async () => state.view)
  const service = studioApprovedReleases(root, handoff, merges, versions, async () => true, async () => state.matches)
  onTestFinished(async () => { service.close(); await rm(root, { recursive: true, force: true }) })
  const approve = (plan = intent) => service.approve(target, plan)
  const status = () => service.status(repository, target.pr)
  const waitForChecks = () => vi.waitFor(async () => expect((await status())?.deployApproval).toBe('waiting-checks'))
  return { state, handoff, versions, service, approve, status, waitForChecks }
}

test('the deploy approval carries through to the matching version after GitHub merges', async () => {
  const { state, service, handoff, versions, approve, status, waitForChecks } = await fixture()
  await approve()
  await waitForChecks()
  expect(handoff).not.toHaveBeenCalled()
  state.merge = 'merged'
  await service.reconcile()
  expect(versions.approve).toHaveBeenCalledExactlyOnceWith(repository, target.pr, state.view, {
    token: 'release-token', revision, ideaId: 'idea', productId: 'workspace',
  })
  expect(await status()).toBeUndefined()
  await service.reconcile()
  expect(versions.approve).toHaveBeenCalledOnce()
})

test.each(['profile', 'version', 'base'])('approval pauses when the %s changes', async changed => {
  const { state, service, versions, approve, status, waitForChecks } = await fixture()
  await approve()
  await waitForChecks()
  state.merge = 'merged'
  if (changed === 'profile') state.view.profileKey = 'changed'
  if (changed === 'version') state.view.nextTag = 'v0.3.6'
  if (changed === 'base') state.matches = false
  await service.reconcile()
  expect((await status())?.status).toBe('release-blocked')
  expect(versions.approve).not.toHaveBeenCalled()
})

test('an approved workflow dispatch requires no second operator approval', async () => {
  const { state, service, handoff, approve, status, waitForChecks } = await fixture()
  await approve({ mode: 'workflow', profileKey: intent.profileKey, token: intent.token, workflow: 'release.yml' })
  await waitForChecks()
  state.merge = 'merged'
  state.view = { ...state.view, status: 'approval-required', workflow: 'release.yml' }
  await service.reconcile()
  expect(handoff).toHaveBeenLastCalledWith(repository, target.pr, {
    action: 'release-handoff-start', token: 'release-token', revision,
  })
  expect((await status())?.status).toBe('requested')
})

test('review proposes the next available patch and pins it to the verified candidate', async () => {
  const files = {
    '.forgegentic/release.json': JSON.stringify({
      trigger: 'git_tag', workflow: 'release.yml', versionSource: { path: 'VERSION', format: 'text' }, versioning: { strategy: 'patch' },
    }),
    VERSION: '0.3.4\n',
  }
  const api = async endpoint => {
    expect(endpoint).toMatch(/^repos\/example\/project\//)
    if (endpoint.endsWith('tags/v0.3.4')) return { object: { sha: revision } }
    if (endpoint.includes('/contents/')) {
      expect(endpoint).toContain('?ref=' + target.baseCommit)
      const path = endpoint.split('/contents/')[1].split('?')[0]
      return { type: 'file', encoding: 'base64', content: Buffer.from(files[path]).toString('base64'), size: files[path].length }
    }
    throw Object.assign(new Error('Missing tag'), { status: 404 })
  }
  const plan = await releaseIntent(repository, target, { api })
  expect(plan).toMatchObject({ mode: 'patch', version: '0.3.5', tag: 'v0.3.5' })
  expect((await releaseIntent(repository, { ...target, commit: 'e'.repeat(64) }, { api })).token).not.toBe(plan.token)
})

test('a previous workflow-only approval surfaces a fresh version decision without publishing', async () => {
  const { state, service, handoff, versions, approve, status, waitForChecks } = await fixture()
  await approve({mode:'workflow',workflow:'release.yml',profileKey:'old-profile'})
  await waitForChecks()
  state.merge = 'merged'
  state.view.workflow = 'release.yml'
  await service.reconcile()
  expect(await status()).toEqual(state.view)
  expect(versions.approve).not.toHaveBeenCalled()
  expect(handoff.mock.calls.every(call => call[2].action === 'release-handoff-status')).toBe(true)
  state.view.profileRevision = 'e'.repeat(64)
  expect((await status()).status).toBe('release-blocked')
})

test('a failed recovery lookup stays read-only and can recover on the next poll', async () => {
  const {state,service,handoff,approve,status,waitForChecks} = await fixture()
  await approve({...intent,mode:'workflow',workflow:'release.yml'})
  await waitForChecks()
  state.merge = 'merged'
  state.view = {...state.view, status:'release-blocked', version:intent.version, tag:intent.tag,
    workflow:'release.yml', releaseBase:'main'}
  await service.reconcile()
  handoff.mockRejectedValueOnce(new Error('offline'))
  await service.reconcile()
  expect((await status()).status).toBe('release-blocked')
  state.view.status = 'released'
  state.view.evidence = repository + '/releases/tag/' + intent.tag
  await service.reconcile()
  expect(await status()).toMatchObject({status:'released',external:true})
  expect(handoff.mock.calls.every(([, , data]) => data.action === 'release-handoff-status')).toBe(true)
})
