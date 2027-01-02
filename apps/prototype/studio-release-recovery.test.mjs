import { createHash } from 'node:crypto'
import { afterEach, expect, test, vi } from 'vitest'
import { observeReplacement, reviewEnvironments } from './studio-release-recovery.mjs'

afterEach(() => vi.unstubAllGlobals())

test('environment notices distinguish reviewer rules from branch rules', async () => {
  const workflow = '    environment: release\n    environment:\n      name: staging\n    environment: ${{ inputs.name }}'
  const request = vi.fn(async path => ({protection_rules:[
    {type:path === 'environments/release' ? 'required_reviewers' : 'branch_policy'}
  ]}))
  expect(await reviewEnvironments(workflow, request)).toEqual(['release'])
  expect(request).toHaveBeenCalledTimes(2)
})

function fixture() {
  const revision = 'a'.repeat(40), sha = 'b'.repeat(40), version = '1.0.1', tag = 'v' + version
  const commit = {sha, parents:[{sha:revision}], files:[{filename:'tools/public.mjs',status:'modified'}]}
  const row = {commit:sha, version, clean:true, target:'linux', archive:'app-v1.0.1-linux.tar.gz', sha256:'c'.repeat(64)}
  const bytes = JSON.stringify({commit:sha, version, tag, rows:[row]})
  const release = {tag_name:tag, draft:false, prerelease:false, published_at:'today', assets:[
    {name:'manifest.json',size:bytes.length,state:'uploaded',digest:'sha256:' + createHash('sha256').update(bytes).digest('hex')},
    {name:row.archive,state:'uploaded',digest:'sha256:' + row.sha256},
  ]}
  vi.stubGlobal('fetch',vi.fn(async () => new Response(bytes)))
  const approvals = [{state:'approved',environments:[{name:'release'}]}]
  const jobs = [{name:'Install linux',head_sha:sha,conclusion:'success'}]
  const request = vi.fn(async path => ({
    ['commits/' + sha]:commit,
    'actions/runs/9/approvals':approvals,
    'actions/runs/9/jobs?filter=latest&per_page=100':{jobs,total_count:1},
    ['releases/tags/' + tag]:release,
  })[path])
  const options = {repository:'https://github.com/example/app', sha, result:{tag,version,revision}, request,
    profile:{workflow:'release.yml',registry:{package:'app'},outcomeJobs:['Install linux']},
    matchingRun:async () => ({id:9,status:'completed',conclusion:'success'}), registryExists:async () => true}
  return {options,commit,release,approvals,jobs}
}

test('recovery preserves the original revision and only observes the replacement', async () => {
  const {options} = fixture()
  expect(await observeReplacement(options)).toMatchObject({status:'released',external:true,
    artifactRevision:options.sha,revision:options.result.revision,outcomeVerified:true})
  expect(options.request.mock.calls.every(args => args.length === 1)).toBe(true)
})

test.each(['parent','source','rename','approval','jobs','manifest','archive','registry'])('blocks changed %s evidence', async kind => {
  const {options,commit,release,approvals,jobs} = fixture()
  if (kind === 'parent') commit.parents = []
  if (kind === 'source') commit.files[0].filename = 'src/main.rs'
  if (kind === 'rename') commit.files[0].status = 'renamed'
  if (kind === 'approval') approvals.pop()
  if (kind === 'jobs') jobs[0].head_sha = options.result.revision
  if (kind === 'manifest') release.assets[0].digest = 'bad'
  if (kind === 'archive') release.assets.pop()
  if (kind === 'registry') options.registryExists = async () => false
  expect((await observeReplacement(options)).status).toBe('release-blocked')
})
