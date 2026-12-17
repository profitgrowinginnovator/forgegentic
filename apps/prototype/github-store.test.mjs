import { generateKeyPairSync } from 'node:crypto'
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
  return { raceNextWrite() { race = true } }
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
