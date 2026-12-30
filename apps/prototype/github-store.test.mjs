import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { afterEach, expect, test, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveFiles, discoveryFiles } from './studio-files.mjs'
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
  const blobs = new Map()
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
    if (url.includes('/contents/idea-files/v1/') || url.includes('/contents/designs/v1/')) {
      const path = new URL(url).pathname
      if (path.includes('/designs/')) expect(path).toMatch(/designs\/v1\/[a-f0-9]{64}\.html$/)
      else expect(path).toMatch(/^\/repos\/example\/history\/contents\/idea-files\/v1\/[0-9a-f]{64}$/)
      if (options.method === 'PUT') {
        const input = JSON.parse(options.body)
        expect(input.branch).toBe('forgegentic-state')
        expect(input.sha).toBeUndefined()
        expect(blobs.has(path)).toBe(false)
        blobs.set(path, Buffer.from(input.content, 'base64'))
        revision = '4'.repeat(40)
        return json({},201)
      }
      expect(new URL(url).searchParams.get('ref')).toBe(revision)
      return blobs.has(path) ? new Response(blobs.get(path)) : new Response(null,{status:404})
    }
    expect(url).toContain(`/contents/studio.json?ref=${revision}`)
    return document ? new Response(JSON.stringify(document)) : new Response(null, { status: 404 })
  })
  return { blobs, stored: () => document, raceNextWrite() { race = true } }
}

afterEach(() => vi.unstubAllGlobals())

test('review reads reuse only the current history revision and isolate local changes', async () => {
  github()
  const fetch = globalThis.fetch
  let reads = 0
  vi.stubGlobal('fetch', async (url, options) => {
    if (url.includes('/contents/studio.json')) reads++
    return fetch(url, options)
  })
  const store = await githubStudioStore({ repository, credentials })
  await store.import({products:[], ideas:[{title:'Saved'}]})
  const first = await store.read()
  first.ideas[0].title = 'Decorated'
  const count = reads
  expect((await store.read()).ideas[0].title).toBe('Saved')
  expect(reads).toBe(count)
  vi.stubGlobal('fetch', async () => new Response(null, {status:403}))
  await expect(store.read()).rejects.toThrow(/403/)
})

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

test.each(['PUBLIC','PRIVATE'])('uploads and restores on the same %s repository history branch',async visibility=>{
  const {blobs}=github(visibility)
  const base=await mkdtemp(join(tmpdir(),'history-attachments-'))
  try {
    const product={id:'p',repository:'https://github.com/example/history'}
    const idea={id:'i'}
    const open=attachmentRoot=>githubStudioStore({repository,credentials,attachmentRoot,allowPublic:visibility==='PUBLIC'})
    const sender=await open(base)
    await saveFiles(base,idea,product,[{name:'source.txt',data:Buffer.from('approved').toString('base64')}])
    const mutation=vi.fn(s=>{s.products.push(product);s.ideas.push({...idea,productId:'p'})})
    await sender.change(mutation)
    expect(mutation).toHaveBeenCalledTimes(1)
    expect(blobs.size).toBe(1)
    const other=join(base,'ubuntu')
    const {mkdir}=await import('node:fs/promises')
    await mkdir(other)
    const receiver=await open(other)
    const saved=await receiver.read()
    await receiver.settled()
    const [file]=await discoveryFiles(other,saved.ideas[0],product)
    expect(await readFile(file.path,'utf8')).toBe('approved')
    expect(blobs.size).toBe(1)
    const [path]=blobs.keys()
    blobs.set(path,Buffer.from('tampered'))
    await rm(file.path)
    await expect(discoveryFiles(other,saved.ideas[0],product)).rejects.toThrow(/digest mismatch/)
    await expect(readFile(file.path)).rejects.toMatchObject({code:'ENOENT'})
  } finally {await rm(base,{recursive:true,force:true})}
})

test('GitHub design storage restores approved bytes under the local product and idea IDs',async()=>{
  const {storeDesign,readDesign}=await import('./studio-design.mjs')
  const {blobs,stored}=github()
  const root=await mkdtemp(join(tmpdir(),'fg-github-designs-'))
  try {
    const open=attachmentRoot=>githubStudioStore({repository,credentials,attachmentRoot})
    const sender=await open(root)
    const product={id:'p',repository:'https://github.com/example/history'}
    const idea={id:'r2',productId:'p'}
    const html='<html>Approved review</html>'
    const design=await storeDesign(root,idea,'generated','Generated design',html)
    idea.prototype={digest:'revision',design,decision:{status:'approved'}}
    await sender.change(s=>{s.products.push(product);s.ideas.push(idea)})
    const path='/repos/example/history/contents/designs/v1/'+design.sha256+'.html'
    expect(blobs.get(path)).toEqual(Buffer.from(html))
    const before=structuredClone(stored())
    const other=await mkdtemp(join(root,'ubuntu-'))
    const receiver=await open(other)
    const saved=await receiver.read()
    expect(await readDesign(other,saved.ideas[0],design)).toBe(html)
    await receiver.settled()
    expect(stored()).toEqual(before)
    blobs.set(path,Buffer.from('conflict'))
    await expect(sender.syncFiles()).rejects.toThrow(/digest mismatch/)
    expect(blobs.get(path).toString()).toBe('conflict')
  } finally {await rm(root,{recursive:true,force:true})}
})
