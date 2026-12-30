import { execFile } from 'node:child_process'
import { createPrivateKey, sign } from 'node:crypto'
import { gzip, gunzip } from 'node:zlib'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const repositoryName = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/
const branchName = /^[A-Za-z0-9_-][A-Za-z0-9_./-]*$/
const maxStored = 1024 * 1024
const maxDecoded = 16 * maxStored
const compress = promisify(gzip)
const expand = promisify(gunzip)

// Keep v1 readable by older Studio clients until compact JSON no longer fits.
// The entire history remains one compare-and-swap commit, including after compression.
async function encodeHistory(state) {
  const raw = Buffer.from(JSON.stringify({ version: 1, state }) + '\n')
  if (raw.length <= maxStored) return raw
  if (raw.length > maxDecoded) throw Error('GitHub Studio history exceeds 16 MiB uncompressed. No changes saved.')
  const data = (await compress(raw)).toString('base64')
  const stored = Buffer.from(JSON.stringify({ version: 2, encoding: 'gzip+base64', data }) + '\n')
  if (stored.length > maxStored) throw Error('Compressed GitHub Studio history exceeds 1 MiB. No changes saved. Use PostgreSQL for larger history.')
  return stored
}

async function decodeHistory(response) {
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > maxStored) throw Error('GitHub Studio history exceeds the stored document limit.')
    chunks.push(chunk)
  }
  const document = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if (document?.version !== 2) return stateFromDocument(document)
  try {
    if (document.encoding !== 'gzip+base64' || typeof document.data !== 'string') throw Error()
    const compressed = Buffer.from(document.data, 'base64')
    if (compressed.toString('base64') !== document.data) throw Error()
    const bytes = await expand(compressed, { maxOutputLength: maxDecoded })
    return stateFromDocument(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
  } catch {
    throw Error('Invalid or oversized compressed GitHub Studio history. No changes saved.')
  }
}

export function githubWorkspaceIdentity(repository) {
  if (!repositoryName.test(repository ?? '') || /\/\.{1,2}$/.test(repository)) {
    throw new Error('Set the Studio workspace repository as GitHub OWNER/REPO.')
  }
  return `https://github.com/${repository.toLowerCase()}`
}

async function request(path, token, { method = 'GET', body, accept = 'application/vnd.github+json', timeout = 12000 } = {}) {
  return fetch(`https://api.github.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: accept, 'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28' },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(timeout),
  }).catch(() => { throw new Error('Studio could not reach GitHub.') })
}

function githubAppAuth(credentials, repository) {
  let app
  try {
    app = JSON.parse(credentials)
  } catch {
    throw new Error('The Studio GitHub App secret must be valid JSON.')
  }
  const { app_id: appId, installation_id: installation, private_key: pem } = app ?? {}
  if (!/^[1-9][0-9]*$/.test(String(appId)) || !/^[1-9][0-9]*$/.test(String(installation))) {
    throw new Error('The Studio GitHub App secret needs app_id and installation_id.')
  }
  const key = createPrivateKey(pem)
  let cached
  let refreshing
  return async () => {
    if (cached && Date.parse(cached.expires_at) > Date.now() + 60000) return cached.token
    refreshing ??= (async () => {
      const now = Math.floor(Date.now() / 1000)
      const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
      const claims = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: now - 60, exp: now + 540, iss: String(appId) })}`
      const jwt = `${claims}.${sign('RSA-SHA256', Buffer.from(claims), key).toString('base64url')}`
      const response = await request(`/app/installations/${installation}/access_tokens`, jwt, {
        method: 'POST', body: { repositories: [repository], permissions: { contents: 'write' } },
      })
      if (!response.ok) throw new Error(`GitHub App authentication failed (HTTP ${response.status}).`)
      cached = await response.json()
      if (!cached.token) throw new Error('GitHub did not issue a Studio installation token.')
      return cached.token
    })().finally(() => { refreshing = undefined })
    return refreshing
  }
}

async function localToken() {
  try {
    return (await exec('gh', ['auth', 'token', '--hostname', 'github.com'], {
      timeout: 5000, maxBuffer: 8192,
    })).stdout.trim()
  } catch {
    throw new Error('Sign in with gh auth login before using GitHub-backed Studio history.')
  }
}

function stateFromDocument(document) {
  if (document?.version !== 1 || !Array.isArray(document.state?.products) || !Array.isArray(document.state?.ideas)) {
    throw new Error('Invalid or unsupported GitHub Studio state document.')
  }
  return document.state
}

export async function githubStudioStore({ repository, branch = 'forgegentic-state', credentials, allowPublic = false, attachmentRoot }) {
  githubWorkspaceIdentity(repository)
  if (!branchName.test(branch) || /\.\.|\/\/|\/$|\.lock$|\/\./.test(branch) || branch.startsWith('refs/')) {
    throw new Error('Set a valid GitHub Studio state branch name.')
  }
  const [owner, name] = repository.split('/')
  const token = credentials ? githubAppAuth(credentials, name) : localToken
  const refName = `refs/heads/${branch}`
  let retryGraphAt = 0
  let attachmentWrites = 0
  async function graphql(query, variables) {
    if (Date.now() < retryGraphAt) return { limited: true }
    const response = await request('/graphql', await token(), { method: 'POST', body: { query, variables } })
    if (!response.ok) throw new Error(`GitHub Studio request failed (HTTP ${response.status}).`)
    const result = await response.json()
    if (result.errors?.some(error => error.type === 'RATE_LIMIT')) {
      retryGraphAt = Math.max(Date.now() + 60000, Number(response.headers.get('x-ratelimit-reset') || 0) * 1000)
      return { limited: true }
    }
    return result
  }

  // Keep reads pinned when the GraphQL quota is exhausted. Writes still
  // require the normal compare-and-swap mutation and never use stale data.
  async function restHead() {
    const slug = owner + '/' + name
    const auth = await token()
    const repo = await request('/repos/' + slug, auth)
    if (!repo.ok) throw Error('GitHub could not read the repository during rate limiting.')
    const meta = await repo.json()
    if (meta.full_name?.toLowerCase() !== slug.toLowerCase() || !meta.default_branch)
      throw Error('Could not confirm the GitHub repository identity.')
    const ref = await request('/repos/' + slug + '/git/ref/heads/' + branch.split('/').map(encodeURIComponent).join('/'), auth)
    if (!ref.ok) throw Error('GitHub could not read the state branch during rate limiting.')
    const data = await ref.json()
    if (data.ref !== refName || data.object?.type !== 'commit') throw Error('Invalid GitHub state reference.')
    return { visibility: meta.visibility?.toUpperCase(), defaultBranchRef: { name: meta.default_branch },
      ref: { id: data.node_id, target: { oid: data.object.sha } } }
  }
  async function head() {
    const result = await graphql(`query ($owner: String!, $name: String!, $ref: String!) {
      repository(owner: $owner, name: $name) {
        visibility defaultBranchRef { name } ref(qualifiedName: $ref) { id target { oid } }
      }
    }`, { owner, name, ref: refName })
    const repo = result.limited ? await restHead() : result.data?.repository
    if (result.errors?.length || !repo) throw new Error('GitHub Studio could not read the state repository.')
    if (repo.visibility !== 'PRIVATE' && !allowPublic) {
      throw new Error('GitHub Studio requires a private state repository unless public history is explicitly enabled.')
    }
    if (!repo.defaultBranchRef || repo.defaultBranchRef.name === branch) {
      throw new Error('GitHub Studio requires a dedicated, non-default state branch.')
    }
    const revision = repo.ref?.target?.oid
    const branchId = repo.ref?.id
    if (!/^[a-f0-9]{40}$|^[a-f0-9]{64}$/.test(revision ?? '') || !branchId) {
      throw new Error('Create the dedicated GitHub Studio state branch before starting Studio.')
    }
    return { revision, branchId }
  }
  // Recheck access and the branch head every time. Only the document at an
  // immutable revision can be reused, and callers decorate their own copy.
  let history
  async function snapshot(readOnly = false) {
    const { revision, branchId } = await head()
    if (readOnly && history?.revision === revision && history.branchId === branchId) {
      return { revision, branchId, exists: true, state: structuredClone(history.state) }
    }
    const response = await request(`/repos/${owner}/${name}/contents/studio.json?ref=${revision}`, await token(), {
      accept: 'application/vnd.github.raw+json',
    })
    if (response.status === 404) return { revision, branchId, exists: false, state: { products: [], ideas: [] } }
    if (!response.ok) throw new Error(`GitHub Studio could not read history (HTTP ${response.status}).`)
    const state = await decodeHistory(response)
    if (readOnly) history = { revision, branchId, state: structuredClone(state) }
    return { revision, branchId, exists: true, state }
  }
  async function save({ revision, branchId }, state) {
    const encoded = await encodeHistory(state)
    const result = await graphql(`mutation ($input: CreateCommitOnBranchInput!) {
      createCommitOnBranch(input: $input) { commit { oid } }
    }`, { input: {
      branch: { id: branchId },
      expectedHeadOid: revision,
      message: { headline: 'Update Forgegentic Studio history' },
      fileChanges: { additions: [{ path: 'studio.json', contents: encoded.toString('base64') }] },
    } })
    if (result.limited) throw Error('GitHub is rate limiting history updates. Retry after ' + new Date(retryGraphAt).toISOString() + '.')
    if (result.data?.createCommitOnBranch?.commit?.oid) return true
    if ((await head()).revision !== revision) return false
    throw new Error('GitHub rejected the Studio history commit. Check repository permissions and branch rules.')
  }
  await head()
  const store = {
    async read() { return (await snapshot(true)).state },
    async change(mutation) {
      for (let attempt = 0; attempt < 5; attempt++) {
        if (Date.now() < retryGraphAt) throw Error("GitHub is rate limiting history updates. Retry after " + new Date(retryGraphAt).toISOString() + ".")
        const generation = attachmentWrites
        let current = await snapshot()
        const { state } = current
        const before = attachmentRoot && JSON.stringify(state)
        const result = await mutation(state)
        // Creating a content-addressed object also advances the state branch.
        // Rebase only if the actual history is unchanged. A concurrent history
        // edit still requires the normal mutation retry at the new head.
        if (generation !== attachmentWrites) {
          const next = await snapshot()
          if (current.exists !== next.exists || before !== JSON.stringify(next.state)) continue
          current = next
        }
        if (await save(current, state)) return result
      }
      throw new Error('GitHub Studio history changed repeatedly. Retry this action.')
    },
    async import(state) {
      stateFromDocument({ version: 1, state })
      const current = await snapshot()
      if (current.exists || !await save(current, state)) throw new Error('Import requires a state branch without studio.json.')
    },
  }
  if (!attachmentRoot) return store
  const { attachmentStore } = await import('./studio-attachment-sync.mjs')
  // Reuse the verified history destination and its visibility. No attachment
  // metadata can select an owner, branch, filename or alternate service.
  let writes = Promise.resolve()
  async function connect() {
    const auth = await token()
    let { revision } = await head()
    const path = (digest,design) => {
      if (!/^[a-f0-9]{64}$/.test(digest)) throw Error('Invalid attachment digest.')
      return '/repos/' + owner + '/' + name + '/contents/' +
        (design ? 'designs/v1/' + digest + '.html' : 'idea-files/v1/' + digest)
    }
    async function get(digest, size, design) {
      const response = await request(path(digest,design) + '?ref=' + revision, auth, {
        accept:'application/vnd.github.raw+json', timeout:120000,
      })
      if (response.status === 404) return
      if (!response.ok) throw Error('Cannot read GitHub attachment (HTTP ' + response.status + ').')
      const chunks = []
      let total = 0
      for await (const chunk of response.body) {
        total += chunk.length
        if (total > size) throw Error('GitHub attachment exceeds approved size.')
        chunks.push(chunk)
      }
      return Buffer.concat(chunks)
    }
    async function create(digest, bytes, design) {
      const existing = await get(digest, bytes.length, design)
      if (existing?.equals(bytes)) return
      if (existing) throw Error('Existing GitHub attachment digest mismatch.')
      // No sha means create only. A concurrent writer may have won the race.
      const response = await request(path(digest,design), auth, { method:'PUT', timeout:120000,
        body:{ branch, message:design ? 'Store Forgegentic generated design' : 'Store Forgegentic idea attachment', content:bytes.toString('base64') },
      })
      if (!response.ok && ![409,422].includes(response.status))
        throw Error('Cannot save GitHub attachment (HTTP ' + response.status + ').')
      attachmentWrites++
      revision = (await head()).revision
      if (!(await get(digest,bytes.length,design))?.equals(bytes)) throw Error('Uploaded attachment could not be verified.')
    }
    function put(digest,bytes,design) {
      const result = writes.then(() => create(digest,bytes,design))
      writes = result.catch(() => {})
      return result
    }
    return {
      get, put,
      getDesign:(digest,size)=>get(digest,size,true),
      putDesign:(digest,bytes)=>put(digest,bytes,true),
    }
  }
  return attachmentStore(store, attachmentRoot, githubWorkspaceIdentity(repository), connect)
}
