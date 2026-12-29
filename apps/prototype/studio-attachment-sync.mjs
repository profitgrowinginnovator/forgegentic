import { mkdir } from 'node:fs/promises'
import { githubStudioStore, githubWorkspaceIdentity } from './github-store.mjs'
import { directory, registerRecovery, syncSource } from './studio-files.mjs'

function records(state, repository, root) {
  const products = new Map(state.products.map(p => [p.id, p]))
  const rows = new Map()
  for (const idea of state.ideas) {
    const product = products.get(idea.productId)
    if (product?.repository !== repository) continue
    const dir = directory(root, idea, product)
    for (const source of [...(idea.sourceHistory ?? []), ...(idea.pendingFiles ?? []), ...(idea.sources ?? [])]) {
      const key = JSON.stringify([dir, source.submission, source.index, source.sha256])
      rows.set(key, { idea:{id:idea.id}, product:{id:product.id,repository}, dir, source })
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
    const key = JSON.stringify([dir, source.submission, source.index, source.sha256])
    if (!active.has(key)) {
      const work = syncSource(root, idea, product, source, remote)
        .then(() => completed.add(key)).finally(() => active.delete(key))
      active.set(key, work)
    }
    return active.get(key)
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
        registerRecovery(row.dir, async source => {
          const remote = await connect(repository)
          await sync({ ...row, source }, remote)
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
        catch (error) { errors.push(row.idea.id+' / '+row.source.name+' / '+error.message) }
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
