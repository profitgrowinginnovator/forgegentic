import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { studioVersionReleases, updateReleaseVersion, prepareReleaseCommit, verifyRelease } from './studio-version-release.mjs'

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
      profileKey: state.profileKey ?? plan.profileKey, releaseBase:'main', token: 'approved-tag',
      evidence: state.publication === 'released' ? repository + '/releases/tag/v0.3.5' : undefined }
  })
  const service = studioVersionReleases(root, undefined, handoff, async () => true,
    { prepare, merges, verifyBase: async () => state.baseMatches })
  onTestFinished(async () => { service.close(); await rm(root, { recursive: true, force: true }) })
  const approve = () => service.approve(repository, pr, plan, { ideaId: 'idea', productId: 'workspace', token: plan.token, revision })
  const waitFor = status => vi.waitFor(async () => expect((await service.status(repository, pr))?.status).toBe(status))
  return { service, state, prepare, handoff, approve, waitFor, merges }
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

test('reconciles a corrected release only after matching publication, profile and base, without dispatch', async () => {
  const { service, state, handoff, approve, waitFor } = await fixture()
  state.mergeStatus = 'commit-changed'
  await approve()
  await waitFor('release-blocked')
  await service.reconcile()
  await waitFor('release-blocked')
  state.publication = 'released'
  state.profileKey = 'other'
  await service.reconcile()
  await waitFor('release-blocked')
  state.profileKey = plan.profileKey
  state.baseMatches = false
  await service.reconcile()
  await waitFor('release-blocked')
  state.baseMatches = true
  await service.reconcile()
  await waitFor('released')
  expect((await service.status(repository,pr)).external).toBe(true)
  expect(handoff.mock.calls.every(call => call[2].action === 'release-handoff-status')).toBe(true)
})

test('repairs one failed version-only head and waits for checks on its replacement', async () => {
  const { service, state, prepare, approve, waitFor, merges } = await fixture()
  state.mergeStatus = 'checks-failed'
  const repaired = 'f'.repeat(64)
  prepare.mockResolvedValueOnce({ repository, pr: releasePr, commit:'e'.repeat(64), base:'main', baseCommit:base })
    .mockResolvedValueOnce({ repository, pr: releasePr, commit:repaired, base:'main', baseCommit:base })
  await approve()
  await waitFor('release-verifying')
  await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(2))
  merges.status = vi.fn(async () => ({ status:'checks-failed' }))
  await service.reconcile()
  expect(merges.status.mock.calls[0][0].commit).toBe(repaired)
  expect(prepare).toHaveBeenCalledTimes(2)
})

const sha = data => createHash('sha256').update(data).digest('hex')
async function project(overrides = {}) {
  const cwd = await mkdtemp(join(tmpdir(),'release-manifests-'))
  onTestFinished(() => rm(cwd,{recursive:true,force:true}))
  const git = (...args) => execFileSync('git',['-c','user.email=test@example.org','-c','user.name=Test',
    '-c','commit.gpgsign=false','-c','core.autocrlf=false', ...args],{cwd,encoding:'utf8'}).trim()
  git('init','-q')
  const cargo = '[package]\nname="tool"\nversion="0.3.4"\n'
  const lock = '[[package]]\nname = "tool"\nversion = "0.3.4"\n'
  const manifest = JSON.stringify({ version:'0.3.4', binary:'original', build:'capture',
    sha256:{'Cargo.toml':sha(cargo),'Cargo.lock':sha(lock)}, ...overrides })
  const index = JSON.stringify({sha256:{'proof.json':sha(manifest)}})
  for (const [file, data] of Object.entries({'Cargo.toml':cargo,'Cargo.lock':lock,'proof.json':manifest,
    'index.json':index,'other.json':'{"version":"0.3.4"}'})) await writeFile(join(cwd,file),data)
  git('add','.')
  git('commit','-qm','base')
  const run = () => prepareReleaseCommit(process.execPath,cwd,git,process.env,{plan:{...plan,versionFiles:[
    {path:'Cargo.toml',format:'cargo'}, {path:'Cargo.lock',format:'cargo-lock',package:'tool'}]}})
  return { cwd,git,run }
}

test('a verifier failure stops release preparation before publication', async () => {
  const {cwd,run} = await project()
  await writeFile(join(cwd,'verifier-suite-run'),"console.log('Forgegentic check: security failed');process.exit(1)")
  await expect(run()).rejects.toThrow(/security/)
  await expect(verifyRelease(join(cwd,'absent'),cwd,process.env)).rejects.toThrow(/before pushing/)
})

test('updates version, lock, checksums and dependent manifests before verification', async () => {
  const {cwd,git,run} = await project()
  await writeFile(join(cwd,'verifier-suite-run'),"if(require('./proof.json').version !== '0.3.5') process.exit(1)")
  const {original,commit} = await run()
  expect(commit).toBe(git('rev-parse','HEAD'))
  expect(original).toBe(git('rev-parse','HEAD^'))
  const proof = JSON.parse(git('show','HEAD:proof.json'))
  expect(proof.captureVersion).toBe('0.3.4')
  for (const path of ['Cargo.toml','Cargo.lock']) expect(proof.sha256[path]).toBe(sha(await readFile(join(cwd,path))))
  expect(JSON.parse(git('show','HEAD:index.json')).sha256['proof.json']).toBe(sha(git('show','HEAD:proof.json')))
  expect(JSON.parse(git('show','HEAD:other.json')).version).toBe('0.3.4')
})

test('does not bless stale baseline checksums or rewrite signatures', async () => {
  const stale = await project({sha256:{'Cargo.lock':'0'.repeat(64)}})
  await expect(stale.run()).rejects.toThrow(/Stale baseline/)
  const signed = await project({signature:'pinned'})
  await expect(signed.run()).rejects.toThrow(/signed/)
})

test('a failed remote check on already verified metadata stays visible without another push', async () => {
  const { service, state, prepare, approve, waitFor } = await fixture()
  state.mergeStatus = 'checks-failed'
  prepare.mockResolvedValueOnce({ repository, pr:releasePr, commit:'e'.repeat(64), base:'main', baseCommit:base, metadataVerified:true })
  await approve()
  await waitFor('release-verifying')
  await vi.waitFor(async () => expect((await service.status(repository, pr)).releaseError).toMatch(/GitHub checks/))
  await service.reconcile()
  expect(prepare).toHaveBeenCalledTimes(1)
})

test('rejects circular checksum references and independent version drift', async () => {
  const cyclic = await project({sha256:{'Cargo.lock':sha('unused'),'index.json':'0'.repeat(64)}})
  await expect(cyclic.run()).rejects.toThrow(/Circular/)
  const different = await project({version:'2.0.0'})
  await expect(different.run()).rejects.toThrow(/independently versioned/)
})
