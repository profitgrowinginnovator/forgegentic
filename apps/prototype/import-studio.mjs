import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { githubStudioStore, githubWorkspaceIdentity } from './github-store.mjs'
import { postgresStudioStore } from './postgres-store.mjs'

const [source, checkout] = process.argv.slice(2)
const workspace = githubWorkspaceIdentity(process.env.FORGEGENTIC_WORKSPACE_GITHUB)
async function readSource() {
  if (source === 'json') {
    return JSON.parse(await readFile(join(process.env.FORGEGENTIC_STUDIO_ROOT, 'studio.json'), 'utf8'))
  }
  if (source !== 'postgres' || !process.env.FORGEGENTIC_DATABASE_URL) {
    throw new Error('Choose JSON or configure FORGEGENTIC_DATABASE_URL to import PostgreSQL history.')
  }
  const store = await postgresStudioStore({
    engine: process.env.FORGEGENTIC_STUDIO_ENGINE,
    namespace: process.env.FORGEGENTIC_IMPORT_DATABASE_NAMESPACE ?? process.env.FORGEGENTIC_DATABASE_NAMESPACE,
    url: process.env.FORGEGENTIC_DATABASE_URL,
    initialize: false,
  })
  return store.read()
}
const state = await readSource()
if (!Array.isArray(state?.products) || !Array.isArray(state?.ideas)) throw new Error('Invalid Studio history.')
if (state.ideas.some(idea => idea.cancellation || idea.discovery?.status === 'running') ||
    state.products.some(product => product.environment?.operation || product.test?.status === 'starting')) {
  throw new Error('Finish or stop active Studio work before importing history.')
}
for (const product of state.products) {
  const hostedPlaceholder = source === 'postgres' && process.env.FORGEGENTIC_IMPORT_DATABASE_NAMESPACE &&
    product.repository === 'forgegentic'
  if (!hostedPlaceholder && product.repository !== checkout && product.repository?.toLowerCase() !== workspace) {
    throw new Error('The source contains a workspace outside the selected checkout.')
  }
  product.repository = workspace
}
const target = await githubStudioStore({
  repository: process.env.FORGEGENTIC_GITHUB_STATE_REPOSITORY,
  branch: process.env.FORGEGENTIC_GITHUB_STATE_BRANCH,
  allowPublic: process.env.FORGEGENTIC_GITHUB_STATE_ALLOW_PUBLIC === '1',
})
await target.import(state)
console.log('Studio history imported into the GitHub state branch.')
