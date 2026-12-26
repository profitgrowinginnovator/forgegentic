import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { studioVersionReleases, updateReleaseVersion } from './studio-version-release.mjs'

const repository = 'https://github.com/example/project'
const pr = repository + '/pull/11'
const releasePr = repository + '/pull/12'
const revision = 'a'.repeat(64)
const base = 'b'.repeat(64)
const mergeRevision = 'c'.repeat(64)
const plan = { status: 'version-bump', version: '0.3.4', baseVersion: '0.3.4', nextVersion: '0.3.5', nextTag: 'v0.3.5',
  token: 'd'.repeat(64), profileKey: 'profile', profileRevision: base, revision,
  versionFiles: [{ path: 'engine/Cargo.toml', format: 'cargo' }] }

test('a Cargo patch changes only the package and its local lock entry', async () => {
  const manifest = await readFile(new URL('../../engine/Cargo.toml', import.meta.url), 'utf8')
  const lock = await readFile(new URL('../../engine/Cargo.lock', import.meta.url), 'utf8')
  const current = /^version = "([^"]+)"$/m.exec(manifest)[1]
  const [major, minor, patch] = current.split('.')
  const next = [major, minor, Number(patch) + 1].join('.')
  expect(updateReleaseVersion(manifest, { format: 'cargo' }, current, next))
    .toBe(manifest.replace('version = "' + current + '"', 'version = "' + next + '"'))
  expect(updateReleaseVersion(lock, { format: 'cargo-lock', package: 'forgegentic' }, current, next))
    .toBe(lock.replace('name = "forgegentic"\nversion = "' + current + '"', 'name = "forgegentic"\nversion = "' + next + '"'))
  expect(updateReleaseVersion('{"version":"1.2.3","dependencies":{"example":"1.2.3"}}', { format: 'json' }, '1.2.3', '1.2.4'))
    .toBe('{"version":"1.2.4","dependencies":{"example":"1.2.3"}}')
  expect(() => updateReleaseVersion(manifest, { format: 'cargo' }, next, [major, minor, Number(patch) + 2].join('.'))).toThrow()
})

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'forgegentic-version-release-'))
  const state = { mergeStatus: 'waiting-checks', publication: 'approval-required', baseMatches: true }
  const prepare = vi.fn(async () => ({ repository, pr: releasePr, commit: 'e'.repeat(64), base: 'main', baseCommit: base }))
  const merges = {
    status: async () => ({ status: state.mergeStatus }),
    approve: async () => ({ status: 'queued' }),
  }
  const handoff = vi.fn(async (_repository, _pr, data) => {
    if (data.action === 'release-handoff-start') { state.publication = 'running'; return { status: 'requested' } }
    return { status: state.publication, version: '0.3.5', tag: 'v0.3.5', revision: mergeRevision,
      profileKey: plan.profileKey, token: 'approved-tag',
      evidence: state.publication === 'released' ? repository + '/releases/tag/v0.3.5' : undefined }
  })
  const service = studioVersionReleases(root, undefined, handoff, async () => true,
    { prepare, merges, verifyBase: async () => state.baseMatches })
  onTestFinished(async () => { service.close(); await rm(root, { recursive: true, force: true }) })
  const approve = () => service.approve(repository, pr, plan, { ideaId: 'idea', productId: 'workspace', token: plan.token, revision })
  const waitFor = status => vi.waitFor(async () => expect((await service.status(repository, pr))?.status).toBe(status))
  return { service, state, prepare, handoff, approve, waitFor }
}

test('one approval prepares a release PR, waits for verification and tags the approved merge', async () => {
  const { service, state, prepare, handoff, approve, waitFor } = await fixture()
  await expect(service.approve(repository, pr, plan, { token: 'stale', revision })).rejects.toThrow(/plan changed/)
  await approve()
  await waitFor('release-verifying')
  await vi.waitFor(async () => expect((await service.status(repository, pr)).deployApproval).toBe('waiting-checks'))
  expect(handoff).not.toHaveBeenCalled()
  state.mergeStatus = 'merged'
  await service.reconcile()
  await waitFor('requested')
  expect(handoff).toHaveBeenCalledWith(repository, releasePr, {
    action: 'release-handoff-start', token: 'approved-tag', revision: mergeRevision,
  })
  state.publication = 'released'
  await service.reconcile()
  await waitFor('released')
  expect((await service.status(repository, pr)).releasePr).toBe(releasePr)
  await approve()
  expect(prepare).toHaveBeenCalledOnce()
})

test('a release merged onto a changed base cannot publish', async () => {
  const { service, state, handoff, approve, waitFor } = await fixture()
  await approve()
  await vi.waitFor(async () => expect((await service.status(repository, pr)).deployApproval).toBe('waiting-checks'))
  state.mergeStatus = 'merged'
  state.baseMatches = false
  await service.reconcile()
  await waitFor('release-blocked')
  expect(handoff.mock.calls.map(([, , data]) => data.action)).toEqual(['release-handoff-status'])
})
