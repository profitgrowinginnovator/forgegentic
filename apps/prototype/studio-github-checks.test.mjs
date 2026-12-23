import { it, expect, vi } from 'vitest'
import { ensureChecks, workflow, releaseProfile, releaseWorkflow } from './studio-github-checks.mjs'

const repository = 'https://github.com/demo/service'
const sha = 'a'.repeat(40)
function fixture(files = [], enabled = true) {
  let configured = false
  return vi.fn(async ([path], input) => {
    if (path === 'repos/demo/service') return {full_name:'demo/service', default_branch:'release'}
    if (path.endsWith('/commits/release')) return {sha}
    if (path.endsWith('/trees/config')) return {tree:[{path:'release.json'}]}
    if (path.endsWith('/trees/'+sha)) return {tree:[...(files.length?[{path:"forgegentic.verify"}]:[]),...(configured?[{path:'.forgegentic',type:'tree',sha:'config'}]:[]),{path:'.github', type:'tree', sha:'github'}]}
    if (path.endsWith('/trees/github')) return {tree:[{path:'workflows', type:'tree', sha:'actions'}]}
    if (path.endsWith('/trees/actions')) return {tree:files.map(path=>({path}))}
    if (path.endsWith('/actions/permissions')) return {enabled}
    if (path === 'graphql') {
      if (!enabled) throw Error('disabled')
      expect(input.expectedHeadOid).toBe(sha)
      expect(input.branch).toEqual({repositoryNameWithOwner:'demo/service',branchName:'release'})
      const {additions}=input.fileChanges
      const expected = {
        '.github/workflows/forgegentic-release.yml': releaseWorkflow,
        '.forgegentic/release.json': releaseProfile,
      }
      if (!files.length) expected['.github/workflows/forgegentic-verify.yml'] = workflow
      if (!files.length) {
        const generated = Buffer.from(additions[1].contents,'base64').toString()
        expect(generated).toContain('paths-ignore:')
        expected['.github/workflows/forgegentic-release.yml'] = generated
      }
      expect(Object.fromEntries(additions.map(item=>[item.path,Buffer.from(item.contents,'base64').toString()]))).toEqual(expected)
      configured=true
      files.push('forgegentic-release.yml')
      return {data:{createCommitOnBranch:{commit:{oid:'b'.repeat(40)}}}}
    }
    throw Error(path)
  })
}
it('sets up checks once, pinned to the inspected default branch',async()=>{
  const api=fixture()
  expect(await ensureChecks(repository,api)).toBe('installed')
  expect(await ensureChecks(repository,api)).toBe('existing')
  expect(api.mock.calls.filter(([[path]])=>path==='graphql')).toHaveLength(1)
  expect(workflow).toContain('contents: read')
  expect(workflow).toContain('verifier-suite-run')
  expect(workflow).toContain('sha256sum --check')
})
it.each(['existing.yaml','CI.yml'])('leaves %s untouched',async name=>{
  const api=fixture([name,'publish.yml'])
  expect(await ensureChecks(repository,api)).toBe('existing')
  expect(api.mock.calls.some(([[path]])=>path==='graphql')).toBe(false)
})
it('does not modify a repository with disabled actions or an incomplete listing',async()=>{
  await expect(ensureChecks(repository,fixture([],false))).rejects.toThrow('Enable GitHub Actions')
  const api=fixture()
  await expect(ensureChecks(repository,(args,...rest)=>args[0].endsWith('/trees/actions')?{truncated:true}:api(args,...rest))).rejects.toThrow('Could not check')
  expect(api.mock.calls.some(([[path]])=>path==='graphql')).toBe(false)
})
it('fails closed on branch protection and accepts a simultaneous installation',async()=>{
  const files=[],api=fixture(files)
  const blocked=(args,...rest)=>args[0]==='graphql'?Promise.reject(Error('protected')):api(args,...rest)
  await expect(ensureChecks(repository,blocked)).rejects.toThrow('branch protection')
  const concurrent=(args,...rest)=>{
    if(args[0]==='graphql') files.push('release.yaml')
    return blocked(args,...rest)
  }
  expect(await ensureChecks(repository,concurrent)).toBe('existing')
})
it('adds only source delivery alongside existing checks', async () => {
  const api = fixture(['ci.yml'])
  expect(await ensureChecks(repository, api)).toBe('installed')
  expect(await ensureChecks(repository, api)).toBe('existing')
  expect(releaseWorkflow).toContain('git archive')
  expect(releaseWorkflow).toContain('verifier-suite-run')
  expect(JSON.parse(releaseProfile).policy).toBe('observe')
})

it('uses refs plus exact revision checks for SHA-256 repositories', async () => {
  const revision = 'c'.repeat(64)
  const api = fixture()
  const result = await ensureChecks(repository, async ([endpoint], input) => {
    if (endpoint.endsWith('/commits/release')) return { sha: revision }
    if (endpoint === 'graphql') {
      expect(input.expectedHeadOid).toBe(revision)
      for (const item of input.fileChanges.additions.filter(entry => entry.path.endsWith('.yml'))) {
        const yaml = Buffer.from(item.contents, 'base64').toString()
        expect(yaml).toContain('|| github.ref }}')
        expect(yaml).toContain('test "$(git rev-parse HEAD)" = "$REVISION"')
      }
      return { data: { createCommitOnBranch: { commit: { oid: 'd'.repeat(64) } } } }
    }
    return api([endpoint.replace(revision, sha)])
  })
  expect(result).toBe('installed')
})
