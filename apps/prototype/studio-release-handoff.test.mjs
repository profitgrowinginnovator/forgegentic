import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, test } from 'vitest'
import { bugOutcome, releaseIntent, reviewReleasePlan, parseReleaseProfile, studioReleaseHandoff } from './studio-release-handoff.mjs'

const repository = 'https://github.com/example/project'
const prUrl = repository + '/pull/9'
const revision = 'a'.repeat(64)
const policyRevision = 'b'.repeat(64)
const status = { action: 'release-handoff-status' }

test('pinned release files yield the same intent and tags are checked again before approval', async () => {
  const candidate = { commit: policyRevision, baseCommit: revision, approvalKey: 'key' }
  const files = {
    '.forgegentic/release.json': JSON.stringify({trigger:'github_workflow', workflow:'release.yml', dispatchDefault:true, outcomeJobs:['Install']}),
    'Cargo.toml': '[package]\nname="demo"\nversion="1.2.3"\n[package.metadata.binstall]\npkg-url="{ repo }/releases/download/v{ version }/demo"',
    '.github/workflows/release.yml': 'gh release create tag\ncargo publish',
  }
  const readBase = async (path, ref) => {
    assert.equal(ref, revision)
    return files[path]
  }
  const tags = new Set(['v1.2.3'])
  const api = async path => {
    assert.match(path, /\/git\/ref\/tags\//)
    return tags.has(path.split('/').at(-1)) ? { object: { sha: revision } } : undefined
  }
  const options = { api, readBase, registryExists: async () => false }
  const first = await releaseIntent(repository, candidate, options)
  assert.equal(first.tag, 'v1.2.4')
  const remote = await releaseIntent(repository, candidate, {
    registryExists: options.registryExists,
    api: async path => {
      if (!path.includes('/contents/')) return api(path)
      const raw = files[path.split('/contents/')[1].split('?')[0]]
      return { type:'file', encoding:'base64', size:raw.length, content:Buffer.from(raw).toString('base64') }
    },
  })
  assert.deepEqual(first, remote)
  tags.add('v1.2.4')
  const next = await releaseIntent(repository, candidate, options)
  assert.equal(next.tag, 'v1.2.5')
  assert.notEqual(next.token, first.token)
  const blocked = await reviewReleasePlan(repository, candidate, { ...options, api: async () => { throw Error('Tag lookup failed') } })
  assert.equal(blocked.approvalKey, undefined)
  assert.equal(blocked.releasePlan, undefined)
})

test('a failed release lookup preserves verified changes and withholds deploy approval until refresh', async () => {
  const candidate = { commit: policyRevision, baseCommit: revision, approvalKey: 'approved',
    changedPaths: ['src/main.rs'], documents: ['README.md'], browserReview: { passed: true } }
  const api = async path => {
    if (path.includes('release.json')) {
      const raw = JSON.stringify({trigger:'github_workflow', workflow:'release.yml', dispatchDefault:true, outcomeJobs:['Install']})
      return {type:'file', encoding:'base64', size:raw.length, content:Buffer.from(raw).toString('base64')}
    }
    assert.match(path, /Cargo\.toml/)
    throw Object.assign(Error('rate limit'), {rateLimited:true, status:403})
  }
  const review = await reviewReleasePlan(repository, candidate, { api })
  assert.match(review.publicationError, /rate-limiting/)
  assert.equal(review.approvalKey, undefined)
  assert.equal(review.releasePlan, undefined)
  assert.deepEqual(review.changedPaths, candidate.changedPaths)
  assert.deepEqual(review.documents, candidate.documents)
  assert.deepEqual(review.browserReview, candidate.browserReview)
  await assert.rejects(releaseIntent(repository, candidate, { api }), /rate limit/)
  const refreshed = await reviewReleasePlan(repository, candidate, { api: async () => undefined })
  assert.equal(refreshed.approvalKey, candidate.approvalKey)
  assert.ok(refreshed.releasePlan.token)
})

async function fixture(profile) {
  const root = await mkdtemp(join(tmpdir(), 'forgegentic-release-test-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const state = { merged: true, profile, version: '1.2.3', published: false, runs: [], mutations: [], tags: new Map() }
  const file = value => ({ type: 'file', encoding: 'base64', size: Buffer.byteLength(value),
    content: Buffer.from(value).toString('base64') })
  const missing = () => { throw Object.assign(new Error('Not found'), { status: 404 }) }
  const api = async (path, body) => {
    const endpoint = path.replace(/^repos\/example\/project\/?/, '')
    if (body) {
      state.mutations.push({ endpoint, body })
      if (endpoint === 'git/refs') state.tags.set(body.ref.slice('refs/tags/'.length), body.sha)
      return
    }
    if (endpoint.startsWith('contents/Cargo.toml?')) return state.cargo
      ? file('[package]\nname="example"\nversion="'+state.version+'"\n[package.metadata.binstall]\npkg-url="{ repo }/releases/download/v{ version }/example"') : missing()
    if (endpoint.startsWith('contents/.github/workflows/release.yml?')) return file('run: gh release create tag\nrun: cargo publish --locked')
    if (endpoint === '') return { default_branch: 'main' }
    if (endpoint === 'pulls/9') return { merged: state.merged, merge_commit_sha: revision, base: { ref: 'main' } }
    if (endpoint === 'commits/main') return { sha: state.head ?? policyRevision }
    if (endpoint === 'contents/.forgegentic/release.json?ref=' + (state.head ?? policyRevision)) {
      return state.profile ? file(JSON.stringify(state.profile)) : missing()
    }
    if (endpoint === 'contents/engine/Cargo.toml?ref=' + revision) {
      return file('[package]\nname = "forgegentic"\nversion = "' + state.version + '"\n[dependencies]\n')
    }
    if (endpoint === 'actions/runs/123/jobs?filter=latest&per_page=100') return {jobs:state.jobs,total_count:state.jobs.length}
    if (endpoint.includes('/runs?')) return { workflow_runs: state.runs }
    if (endpoint.startsWith('git/ref/tags/')) {
      const sha = state.tags.get(decodeURIComponent(endpoint.slice('git/ref/tags/'.length)))
      return sha ? { object: { sha, type: 'commit' } } : missing()
    }
    if (endpoint.startsWith('releases/tags/')) return state.published ? { draft: false, published_at: '2026-12-20' } : missing()
    if (endpoint === 'actions/runs/123/pending_deployments') return state.pending ?? []
    if (endpoint === 'actions/runs/123/artifacts') return { artifacts: state.artifacts ?? [] }
    throw new Error('Unexpected request: ' + endpoint)
  }
  const service = studioReleaseHandoff(root, api, async (_, version) => state.cratePublished === true || state.cratePublished === version)
  return { state, intent: () => releaseIntent(repository,{commit:policyRevision,baseCommit:revision},{ api, registryExists: async (_, version) => state.cratePublished === true || state.cratePublished === version }), retry: approval => service(repository, prUrl, status, approval), inspect: () => service(repository, prUrl, status),
    start: (plan, action = 'release-handoff-start', fields) => service(repository, prUrl,
      { action, token: plan.token, revision: plan.revision, ...fields }) }
}

test('tag handoff rejects reused versions and verifies the release and crate for the exact ref', async () => {
  const { state, inspect, start } = await fixture({
    trigger: 'git_tag', workflow: 'studio-release.yml', versionSource: { path: 'engine/Cargo.toml', format: 'cargo' },
    registry: { provider: 'crates.io', package: 'forgegentic' },
  })
  state.merged = false
  assert.equal((await inspect()).status, 'waiting-merge')
  state.merged = true
  state.tags.set('v1.2.3', 'c'.repeat(64))
  assert.equal((await inspect()).status, 'version-bump')
  state.version = '1.2.4'
  const plan = await inspect()
  assert.equal(plan.status, 'approval-required')
  await assert.rejects(start({ ...plan, revision: 'd'.repeat(64) }), /plan changed/)
  assert.equal(state.mutations.length, 0)
  await start(plan)
  assert.deepEqual(state.mutations, [{ endpoint: 'git/refs', body: { ref: 'refs/tags/v1.2.4', sha: revision } }])
  await assert.rejects(start(plan), /plan changed/)
  state.runs = [{ id: 123, head_sha: revision, head_branch: 'v1.2.4', event: 'push', status: 'completed', conclusion: 'success' }]
  assert.equal((await inspect()).status, 'waiting-artifact')
  state.published = true
  state.cratePublished = true
  assert.equal((await inspect()).status, 'released')
})

test('workflow dispatch uses a pinned ref and tracks only evidence from the matching commit', async () => {
  const { state, inspect, start } = await fixture({ trigger: 'github_workflow', workflow: 'publish.yml', artifact: 'package' })
  const plan = await inspect()
  assert.match(plan.tag, /^forgegentic-dispatch-/)
  await start(plan)
  assert.equal(state.tags.get(plan.tag), revision)
  assert.deepEqual(state.mutations[1], { endpoint: 'actions/workflows/publish.yml/dispatches', body: { ref: plan.tag } })
  state.runs = [{ id: 123, head_sha: 'c'.repeat(64), head_branch: plan.tag, event: 'workflow_dispatch', status: 'completed', conclusion: 'success' }]
  assert.equal((await inspect()).status, 'requested')
  state.runs[0].head_sha = revision
  assert.equal((await inspect()).status, 'waiting-artifact')
  state.artifacts = [{ name: 'package', expired: false }]
  assert.equal((await inspect()).status, 'released')
})

test('observe and external profiles do not start GitHub publication', async () => {
  const { state, inspect, start } = await fixture({ trigger: 'on_merge', workflow: 'publish.yml' })
  assert.equal((await inspect()).status, 'waiting-run')
  state.runs = [{ id: 123, head_sha: revision, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success' }]
  assert.equal((await inspect()).status, 'workflow-succeeded')
  state.profile = { trigger: 'external' }
  const plan = await inspect()
  await assert.rejects(start(plan, 'release-handoff-external', { evidence: 'http://example.com/release' }), /HTTPS/)
  await start(plan, 'release-handoff-external', { evidence: 'https://example.com/release' })
  assert.equal((await inspect()).status, 'recorded')
  assert.deepEqual(state.mutations, [])
})

test('accepts a verified setup-only child but rejects additional changes', async () => {
  const { releaseProfile, releasePath, releaseWorkflow } = await import('./studio-github-checks.mjs')
  const files = [releasePath, '.forgegentic/release.json'].map(filename => ({ filename, status: 'added' }))
  const api = async path => {
    const endpoint = path.replace(/^repos\/example\/project\/?/, '')
    if (!endpoint) return { default_branch: 'main' }
    if (endpoint === 'pulls/9') return { merged: true, merge_commit_sha: revision, base: { ref: 'main' } }
    if (endpoint.startsWith('commits?')) return [{ sha: policyRevision, parents: [{ sha: revision }] }]
    if (endpoint.startsWith('commits/')) return { sha: policyRevision, files }
    if (endpoint.startsWith('contents/')) {
      const value = endpoint.includes(releasePath) ? releaseWorkflow : releaseProfile
      return { type: 'file', encoding: 'base64', size: value.length, content: Buffer.from(value).toString('base64') }
    }
    if (endpoint.includes('/runs?')) return { workflow_runs: [{ id: 42, head_sha: policyRevision,
      head_branch: 'main', event: 'push', conclusion: 'success' }] }
    if (endpoint.endsWith('/artifacts')) return { artifacts: [{ name: 'verified-source', expired: false }] }
    throw Error(path)
  }
  const resolve = studioReleaseHandoff('.', api)
  const result = await resolve(repository, prUrl, status)
  assert.equal(result.status, 'released')
  assert.equal(result.artifactRevision, policyRevision)
  assert.equal(result.revision, revision)
  files.push({ filename: 'app.js', status: 'modified' })
  assert.equal((await resolve(repository, prUrl, status)).status, 'waiting-run')
})

test('protected main dispatch pins the reviewed SHA and requires every post-install result', async () => {
  const profile = {trigger:'github_workflow', workflow:'release.yml', dispatchDefault:true, outcomeJobs:['Install arm','Install intel']}
  const {state, inspect, start, retry} = await fixture(profile)
  assert.equal((await inspect()).status,'ref-conflict')
  state.head = revision
  const plan = await inspect()
  await start(plan)
  assert.deepEqual(state.mutations,[{endpoint:'actions/workflows/release.yml/dispatches',body:{ref:'main','inputs[expected_sha]':revision}}])
  state.runs = [{id:123,head_sha:revision,head_branch:'main',event:'workflow_dispatch',status:'completed',run_attempt:1,conclusion:'success'}]
  state.jobs = [{head_sha:revision,name:'Install arm',conclusion:'success'}]
  assert.equal((await inspect()).status,'failed')
  state.jobs.push({head_sha:revision,name:'Install intel',conclusion:'skipped'})
  assert.deepEqual((await inspect()).outcomeFailures,['Install intel'])
  state.jobs[1].conclusion='failure'
  state.runs[0].conclusion='failure'
  assert.equal((await inspect()).status,'failed')
  assert.equal((await retry({...plan,profileKey:'changed'})).status,'failed')
  assert.equal((await retry(plan)).retrying,true)
  await retry(plan)
  assert.equal(state.mutations.length,2)
  assert.equal(state.mutations[1].endpoint,'actions/runs/123/rerun-failed-jobs')
  state.runs[0].run_attempt=2
  state.jobs[1].conclusion='success'
  state.runs[0].conclusion='success'
  assert.equal((await inspect()).outcomeVerified,true)
  assert.equal((await inspect()).status,'released')
  state.jobs[1].head_sha=policyRevision
  assert.equal((await inspect()).status,'failed')
  assert.throws(()=>parseReleaseProfile(JSON.stringify({...profile,outcomeJobs:[]})))
})

test('source-only releases need separate defect evidence pinned to the deployment',async () => {
  const root=await mkdtemp(join(tmpdir(),'fg-outcome-'))
  onTestFinished(()=>rm(root,{recursive:true,force:true}))
  const idea={id:'bug',productId:'app',workType:'bug-fix'}
  const release={prUrl,revision,status:'released',evidence:'https://example.com/source'}
  const pending=await bugOutcome(root,idea,release,status)
  assert.equal(pending.status,'waiting-external')
  const submit={action:'release-handoff-external',token:pending.token,revision,evidence:release.evidence}
  await assert.rejects(bugOutcome(root,idea,release,submit))
  submit.evidence='https://example.com/verified-install'
  assert.equal((await bugOutcome(root,idea,release,submit)).status,'recorded')
  assert.equal((await bugOutcome(root,idea,{...release,revision:policyRevision},status)).status,'waiting-external')
  assert.equal((await bugOutcome(root,{},release,status)).status,'released')
})

test('Cargo publication on main proposes a version PR before dispatch and requires both publication receipts', async () => {
  const { state, inspect, start, intent } = await fixture({
    trigger:'github_workflow', workflow:'release.yml', dispatchDefault:true, outcomeJobs:['Install arm']
  })
  state.head = revision
  state.cargo = true
  state.tags.set('v1.2.3', policyRevision)
  state.runs = [{ id:123, head_branch:'main', head_sha:revision, event:'workflow_dispatch', status:'waiting' }]
  const plan = await inspect()
  assert.equal(plan.status, 'version-bump')
  assert.equal(plan.nextTag, 'v1.2.4')
  assert.deepEqual(plan.versionFiles.map(f => f.path), ['Cargo.toml','Cargo.lock'])
  assert.equal((await intent()).mode, 'patch')
  await assert.rejects(start(plan))
  assert.deepEqual(state.mutations, [])
  state.runs = []
  state.version = '1.2.4'
  const fresh = await inspect()
  assert.equal(fresh.profileKey, plan.profileKey)
  assert.equal(fresh.status, 'approval-required')
  await start(fresh)
  assert.deepEqual(state.mutations, [{endpoint:'actions/workflows/release.yml/dispatches',body:{ref:'main','inputs[expected_sha]':revision}}])
  state.runs = [{ id:123, head_branch:'main', head_sha:revision, event:'workflow_dispatch', status:'completed', conclusion:'success' }]
  state.jobs = [{name:'Install arm',head_sha:revision,conclusion:'success'}]
  assert.equal((await inspect()).status, 'waiting-artifact')
  state.tags.set('v1.2.4',revision)
  state.published = true
  assert.equal((await inspect()).status, 'waiting-artifact')
  state.cratePublished = true
  assert.equal((await inspect()).status, 'released')
})

test('a failed dispatch cannot mask a registry-only collision', async () => {
  const profile = { trigger:'github_workflow', workflow:'publish.yml', dispatchDefault:true,
    versionSource:{format:'cargo',path:'engine/Cargo.toml'}, registry:{provider:'crates.io',package:'example'},
    versioning:{strategy:'patch'} }
  const {state, inspect, intent} = await fixture(profile)
  state.head = revision
  state.cratePublished = '1.2.3'
  state.tags.set('v1.2.4', policyRevision)
  state.runs = [{ id:123, head_branch:'main', head_sha:revision, event:'workflow_dispatch', status:'completed', conclusion:'failure' }]
  assert.equal((await intent()).tag, 'v1.2.5')
  assert.equal((await inspect()).nextVersion, '1.2.5')
  assert.deepEqual(state.mutations, [])
})

test('a pending reviewer gate links to the pinned run and clears when it resumes', async () => {
  const {state,inspect} = await fixture({trigger:'github_workflow',workflow:'release.yml',dispatchDefault:true})
  state.head = revision
  state.runs = [{id:123,head_branch:'main',head_sha:revision,event:'workflow_dispatch',status:'waiting'}]
  assert.equal((await inspect()).status,'running')
  state.pending = [{environment:{name:'release'},reviewers:[{type:'User'}]}]
  const plan = await inspect()
  assert.equal(plan.status,'waiting-approval')
  assert.deepEqual(plan.environments,['release'])
  assert.equal(plan.runUrl,repository+'/actions/runs/123')
  state.runs[0].status = 'in_progress'
  assert.equal((await inspect()).status,'running')
  assert.deepEqual(state.mutations,[])
})
