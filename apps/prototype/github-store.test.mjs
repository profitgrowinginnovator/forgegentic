import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { afterEach, expect, test, vi } from 'vitest'
import { githubStudioStore } from './github-store.mjs'

const repository = 'example/history'
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const credentials = JSON.stringify({
  app_id: 1, installation_id: 2, private_key: privateKey.export({ format: 'pem', type: 'pkcs8' }),
})

function github(visibility = 'PRIVATE') {
  let revision = '1'.repeat(40)
  let document
  let race = false
  const json = (body, status = 200) => Response.json(body, { status })
  vi.stubGlobal('fetch', async (url, options) => {
    expect(new URL(url).origin).toBe('https://api.github.com')
    if (url.endsWith('/access_tokens')) {
      expect(JSON.parse(options.body)).toEqual({ repositories: ['history'], permissions: { contents: 'write' } })
      return json({ token: 'mock', expires_at: new Date(Date.now() + 3600000).toISOString() })
    }
    if (url.endsWith('/graphql')) {
      const { query, variables } = JSON.parse(options.body)
      if (query.startsWith('query')) return json({ data: { repository: {
        visibility, defaultBranchRef: { name: 'main' }, ref: { id: 'history-ref', target: { oid: revision } },
      } } })
      if (race) {
        race = false
        revision = '2'.repeat(40)
        document = { version: 1, state: { products: [], ideas: [{ title: 'Concurrent idea' }] } }
      }
      const { branch, expectedHeadOid, fileChanges } = variables.input
      expect(branch).toEqual({ id: 'history-ref' })
      if (expectedHeadOid !== revision) return json({ errors: [{ message: 'Expected branch head changed' }] })
      document = JSON.parse(Buffer.from(fileChanges.additions[0].contents, 'base64'))
      revision = '3'.repeat(40)
      return json({ data: { createCommitOnBranch: { commit: { oid: revision } } } })
    }
    expect(url).toContain(`/contents/studio.json?ref=${revision}`)
    return document ? new Response(JSON.stringify(document)) : new Response(null, { status: 404 })
  })
  return { stored: () => document, raceNextWrite() { race = true } }
}

afterEach(() => vi.unstubAllGlobals())

test('changes retry at the new head and preserve the concurrent commit', async () => {
  const remote = github()
  const store = await githubStudioStore({ repository, credentials })
  remote.raceNextWrite()
  await store.change(state => state.ideas.push({ title: 'Local idea' }))
  expect((await store.read()).ideas.map(idea => idea.title)).toEqual(['Concurrent idea', 'Local idea'])
})

test('imports only into empty state and refuses public repositories by default', async () => {
  github('PUBLIC')
  await expect(githubStudioStore({ repository, credentials })).rejects.toThrow('private state repository')
  const store = await githubStudioStore({ repository, credentials, allowPublic: true })
  const state = { products: [], ideas: [{ title: 'Imported idea' }] }
  await store.import(state)
  expect(await store.read()).toEqual(state)
  await expect(store.import(state)).rejects.toThrow('without studio.json')
})

test('rate-limited reads validate repository and ref and never fall back to blind writes', async () => {
  let ref = 'refs/heads/forgegentic-state'
  const sha = 'e'.repeat(40)
  const api = vi.fn(async url => {
    if (url.endsWith('/access_tokens')) return Response.json({token:'mock', expires_at:'2099-01-01'})
    if (url.endsWith('/graphql')) return Response.json({errors:[{type:'RATE_LIMIT'}]})
    if (url.endsWith('/repos/example/history')) return Response.json({full_name:repository, visibility:'private', default_branch:'main'})
    if (url.endsWith('/git/ref/heads/forgegentic-state')) return Response.json({ref, node_id:'node', object:{type:'commit',sha}})
    expect(url.endsWith('/contents/studio.json?ref=' + sha)).toBe(true)
    return Response.json({version:1,state:{products:[],ideas:[{title:'Existing'}]}})
  })
  vi.stubGlobal('fetch', api)
  const store = await githubStudioStore({repository, credentials})
  expect((await store.read()).ideas[0].title).toBe('Existing')
  const mutate = vi.fn()
  await expect(store.change(mutate)).rejects.toThrow('rate limiting')
  expect(mutate).not.toHaveBeenCalled()
  ref = 'refs/heads/main'
  await expect(store.read()).rejects.toThrow('Invalid GitHub state reference')
})

test('compact JSON retains compatibility until the history needs compression', async () => {
  const remote = github()
  const store = await githubStudioStore({ repository, credentials })
  const idea = { title: '新しい idea', body: 'é'.repeat(20000) }
  const state = { products: [{ id: 'p' }], ideas: Array(16).fill(idea) }
  await store.import(state)
  expect(remote.stored().version).toBe(1)
  await store.change(draft => draft.ideas.push(...Array(15).fill(idea)))
  expect(remote.stored()).toMatchObject({ version: 2, encoding: 'gzip+base64' })
  const reopened = await githubStudioStore({ repository, credentials })
  expect(await reopened.read()).toEqual({ ...state, ideas: Array(31).fill(idea) })
  await reopened.change(draft => draft.ideas.push({ title: 'Next' }))
  expect((await store.read()).ideas.at(-1)).toEqual({ title: 'Next' })
  remote.stored().data = 'corrupt'
  const mutate = vi.fn()
  await expect(store.change(mutate)).rejects.toThrow(/compressed GitHub Studio history/)
  expect(mutate).not.toHaveBeenCalled()
})

test('oversized writes leave the previous history intact', async () => {
  github()
  const store = await githubStudioStore({ repository, credentials })
  const initial = { products: [], ideas: [{ title: 'Retain me' }] }
  await store.import(initial)
  await expect(store.change(draft => draft.ideas.push({ title: 'x'.repeat(16 * 1024 * 1024) }))).rejects.toThrow(/16 MiB/)
  await expect(store.change(draft => draft.ideas.push({ title: randomBytes(1024 * 1024).toString('base64') }))).rejects.toThrow(/Compressed/)
  expect(await store.read()).toEqual(initial)
})
