import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { fileStudioStore } from './product-store.mjs'
import { githubStudioStore, githubWorkspaceIdentity } from './github-store.mjs'

const exec = promisify(execFile)

export function managedWorkspaces({ root, engine, local }) {
  const catalog = fileStudioStore(join(root, 'managed'))
  const preparedStores = new Map()
  const signIns = new Map()
  let adding = false

  function githubStore(binding) {
    let pending = preparedStores.get(binding.repository)
    if (!pending) {
      pending = githubStudioStore({
        repository: binding.repository.slice('https://github.com/'.length),
        allowPublic: true, // The operator selected history on the source repository.
        attachmentRoot: root,
      }).catch(error => {
        preparedStores.delete(binding.repository)
        throw error
      })
      preparedStores.set(binding.repository, pending)
    }
    return pending
  }

  async function read({ partial = false } = {}) {
    const [base, registry] = await Promise.all([local.read(), catalog.read()])
    const unavailableRepositories = []
    const states = await Promise.all(registry.products.filter(entry => entry.storage === 'github').map(async entry => {
      let saved
      try {
        saved = await (await githubStore(entry)).read()
      } catch (error) {
        if (!partial) throw error
        // Retry reads only. Never replay a mutation or substitute local storage.
        try {
          saved = await (await githubStore(entry)).read()
        } catch {
          unavailableRepositories.push(entry.repository)
          return { products: [], ideas: [] }
        }
      }
      if (!saved.products.every(product => product.repository === entry.repository)) {
        throw new Error('GitHub history contains a different workspace repository.')
      }
      return saved
    }))
    return {
      products: base.products.concat(...states.map(saved => saved.products)),
      ideas: base.ideas.concat(...states.map(saved => saved.ideas)),
      bindings: registry.products,
      ...(unavailableRepositories.length ? { unavailableRepositories: unavailableRepositories.sort() } : {}),
    }
  }

  function scope(snapshot, productId) {
    const repository = snapshot.products.find(item => item.id === productId)?.repository
    if (!repository && snapshot.unavailableRepositories?.length) {
      throw Error("GitHub history is unavailable for this workspace. Retry when the repository is accessible.")
    }
    const binding = snapshot.bindings.find(entry => entry.repository === repository)
    return binding?.storage === 'github' ? githubStore(binding) : local
  }

  async function add(data) {
    const repository = githubWorkspaceIdentity(data.repository)
    if (!['connect', 'create'].includes(data.mode) || !['github', 'local'].includes(data.storage) ||
        !['private', 'public', undefined].includes(data.visibility)) throw new Error('Choose valid workspace settings.')
    if (adding) throw new Error('Another GitHub workspace is being prepared.')
    adding = true
    try {
      const registry = await catalog.read()
      if (registry.products.some(item => item.repository === repository)) throw new Error('This repository is already connected.')
      let binding
      try {
        const { stdout } = await exec(engine, ['studio-github', root, data.mode, data.repository,
          data.visibility ?? 'private', data.storage], { timeout: 120000, maxBuffer: 1024 * 1024 })
        binding = { ...JSON.parse(stdout), storage: data.storage }
      } catch (error) {
        throw new Error(error.stderr?.trim().split('\n').at(-1) || 'Could not prepare the GitHub repository.')
      }
      // Keep checkout bindings on the operator's device even when workspace history is on GitHub.
      const target = binding.storage === 'github' ? await githubStore(binding) : local
      const existing = await target.read()
      if (binding.storage === 'github' && !existing.products.every(product => product.repository === repository)) {
        throw new Error('GitHub history contains a different workspace repository.')
      }
      const selected = existing.products.find(product => product.repository === repository && !product.archivedAt)
      const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : repository.split('/').at(-1)
      if (name.length > 100) throw new Error('Workspace names must be at most 100 characters.')
      const id = selected?.id ?? await target.change(history => {
        const current = history.products.find(product => product.repository === repository && !product.archivedAt)
        if (current) return current.id
        const id = randomUUID()
        history.products.push({ id, name, repository, createdAt: new Date().toISOString() })
        return id
      })
      await catalog.change(state => { state.products.push(binding) })
      return id
    } finally {
      adding = false
    }
  }

  async function authentication() {
    const status = async (program, args) => exec(program, args, { timeout: 4000 }).then(() => true, () => false)
    const [githubAuthenticated, codexAuthenticated] = await Promise.all([
      status('gh', ['auth', 'status', '--hostname', 'github.com']),
      status('codex', ['login', 'status']),
    ])
    return { githubSetup: true, githubAuthenticated, codexAuthenticated,
      signIns: Object.fromEntries(signIns) }
  }

  function signIn(provider) {
    if (provider !== 'github' && provider !== 'codex') throw new Error('Unknown sign-in provider.')
    if (signIns.get(provider)?.status === 'pending') return
    const github = provider === 'github'
    const session = { status: 'pending', code: undefined }
    signIns.set(provider, session)
    const child = spawn(github ? 'gh' : 'codex', github
      ? ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web']
      : ['login', '--device-auth'], { stdio: ['pipe', 'pipe', 'pipe'] })
    const timeout = setTimeout(() => child.kill(), 10 * 60 * 1000)
    timeout.unref()
    let tail = ''
    function receive(chunk) {
      tail = (tail + chunk).slice(-2048)
      const code = /\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/.exec(tail)
      if (code) session.code = code[0]
      if (github && /press enter/i.test(tail) && !child.stdin.writableEnded) child.stdin.end('\n')
    }
    child.stdout.setEncoding('utf8').on('data', receive)
    child.stderr.setEncoding('utf8').on('data', receive)
    child.stdin.on('error', () => {})
    child.once('error', () => { session.status = 'failed'; clearTimeout(timeout) })
    child.once('close', code => {
      session.status = code === 0 ? 'complete' : 'failed'
      delete session.code
      clearTimeout(timeout)
    })
  }

  return { read, scope, add, authentication, signIn }
}
