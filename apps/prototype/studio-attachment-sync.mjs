import { mkdir } from 'node:fs/promises'
import { githubStudioStore, githubWorkspaceIdentity } from './github-store.mjs'
import { designFile, registerDesignRecovery, syncDesign } from './studio-design.mjs'
import { directory, registerRecovery, syncSource } from './studio-files.mjs'

function records(state, repository, root) {
  const products = new Map(state.products.map(p => [p.id, p]))
  const rows = new Map()
  for (const idea of state.ideas) {
    const product = products.get(idea.productId)
    if (product?.repository !== repository) continue
    const dir = directory(root, idea, product)
    const identity = {id:idea.id,productId:product.id}
    for (const record of [idea.prototype,idea.discovery?.result,...(idea.prototypeHistory ?? [])]) {
      const design = record?.design
      if (design?.kind !== 'generated') continue
      const key = designFile(root,identity,design)
      const archive = rows.get(key)?.archive ?? {repository,digests:new Set()}
      if (record === idea.discovery?.result) archive.runId = idea.discovery.runId
      else if (/^[a-f0-9]{64}$/.test(record.digest)) archive.digests.add(record.digest)
      rows.set(key,{key,idea:identity,design,archive})
    }
    for (const source of [...(idea.sourceHistory ?? []), ...(idea.pendingFiles ?? []), ...(idea.sources ?? [])]) {
      const key = JSON.stringify([dir, source.submission, source.index, source.sha256])
      rows.set(key, { key, idea:{id:idea.id}, product:{id:product.id,repository}, dir, source })
    }
  }
  return rows
}

export function attachmentStore(store, root, repository, connect) {
  const active = new Map()
  const completed = new Set()
  let unavailableUntil = 0
  let background
  function sync(row, remote) {
    const { dir, idea, product, source } = row
    const { key } = row
    if (!active.has(key)) {
      const work = (row.design
        ? syncDesign(root,idea,row.design,remote,row.archive)
        : syncSource(root,idea,product,source,remote))
        .then(() => completed.add(key)).finally(() => active.delete(key))
      active.set(key, work)
    }
    return active.get(key)
  }
  function registerDesign(row) {
    registerDesignRecovery(row.key, async () => sync(row,await connect(repository)))
  }
  async function backfill(rows) {
    const remote = await connect(repository)
    for (const [key, row] of rows) {
      if (completed.has(key)) continue
      try { await sync(row,remote) }
      catch (error) {
        // A file still on a different device must not block the rest of the history.
        unavailableUntil = Date.now() + 60000
        console.warn('Attachment sync deferred:',error.message)
      }
    }
  }
  return {
    ...store,
    async read() {
      const state = await store.read()
      const rows = records(state, repository, root)
      for (const row of rows.values()) {
        if (row.design) {
          registerDesign(row)
          continue
        }
        registerRecovery(row.dir, async source => {
          const remote = await connect(repository)
          await sync({ ...row, source, key:JSON.stringify([row.dir,source.submission,source.index,source.sha256]) }, remote)
        })
      }
      if (!background && Date.now() >= unavailableUntil && [...rows.keys()].some(key => !completed.has(key))) {
        background = backfill(rows).catch(error => {
          unavailableUntil = Date.now() + 60000
          console.warn('Attachment sync deferred:',error.message)
        }).finally(() => { background = undefined })
      }
      return state
    },
    async change(mutation) {
      return store.change(async state => {
        const before = records(state, repository, root)
        for (const row of before.values()) if (row.design) registerDesign(row)
        const result = await mutation(state)
        const added = [...records(state, repository, root)].filter(([key]) => !before.has(key))
        if (added.length) {
          const remote = await connect(repository)
          for (const [,row] of added) await sync(row, remote)
        }
        return result
      })
    },
    async settled() { await background },
    async syncFiles() {
      const state = await store.read()
      if (!state.products.length || state.products.some(p => p.repository !== repository))
        throw Error('No matching GitHub Studio workspace.')
      await mkdir(root,{recursive:true,mode:0o700})
      const remote = await connect(repository)
      const errors = []
      let verified = 0
      for (const row of records(state,repository,root).values()) {
        try { await sync(row,remote); verified++ }
        catch (error) { errors.push(row.idea.id+' / '+(row.design ? 'generated design' : row.source.name)+' / '+error.message) }
      }
      if (errors.length) throw Error(verified+' verified. '+errors.join('\n'))
      return { repository, verified }
    },
  }
}

export async function syncWorkspace(root, slug) {
  githubWorkspaceIdentity(slug)
  const store = await githubStudioStore({repository:slug, allowPublic:true, attachmentRoot:root})
  return store.syncFiles()
}
