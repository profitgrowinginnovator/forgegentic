import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { setTimeout } from 'node:timers/promises'
import { postgresStudioStore } from './postgres-store.mjs'
import { githubStudioStore } from './github-store.mjs'
import { studioBridge } from './studio-bridge.mjs'

const { FORGEGENTIC_DATABASE_URL: url, FORGEGENTIC_DATABASE_NAMESPACE: namespace,
  FORGEGENTIC_ALLOYDB_INSTANCE: alloydb, FORGEGENTIC_STUDIO_REPOSITORY: repository,
  FORGEGENTIC_GITHUB_STATE_REPOSITORY: historyRepository, FORGEGENTIC_GITHUB_APP: credentials } = process.env
if (!repository || (historyRepository ? (!credentials || url || alloydb) : (!url || !namespace))) {
  throw new Error('Cloud Studio requires a workspace repository and either PostgreSQL or GitHub App-backed history.')
}
delete process.env.FORGEGENTIC_DATABASE_URL
delete process.env.FORGEGENTIC_GITHUB_APP

let proxy
if (alloydb) {
  proxy = spawn('alloydb-auth-proxy', [alloydb, '--public-ip', '--address=127.0.0.1', '--port=5432'], { stdio: 'inherit' })
  proxy.on('error', () => process.exit(1))
  proxy.on('exit', () => process.exit(1))
  await once(proxy, 'spawn')
}

const database = { engine: '/usr/local/bin/forgegentic', namespace, url }
const store = historyRepository
  ? await githubStudioStore({ repository: historyRepository, credentials,
    branch: process.env.FORGEGENTIC_GITHUB_STATE_BRANCH,
    allowPublic: process.env.FORGEGENTIC_GITHUB_STATE_ALLOW_PUBLIC === '1' })
  : await connect(database, Boolean(proxy))

async function connect(config, retry) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await postgresStudioStore(config)
    } catch (error) {
      if (!retry || attempt === 3) throw error
      await setTimeout(1000)
    }
  }
}

let studio
studioBridge({ repositories: [repository], docker: false, hosted: true, store })
  .configureServer({ middlewares: { use: (_, handler) => { studio = handler } } })

const root = new URL('./dist/', import.meta.url)
const files = new Set(await readdir(root, { recursive: true }))
if (!files.has('index.html')) throw new Error('The Studio frontend was not built.')
const contentTypes = new Map([
  ['html', 'text/html; charset=utf-8'], ['js', 'text/javascript; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'], ['png', 'image/png'], ['ico', 'image/x-icon'],
])
const server = createServer(async (request, response) => {
  const path = request.url?.split('?', 1)[0]
  if (path === '/api/v1/studio' || path === '/api/v1/studio/') {
    request.url = '/'
    return studio(request, response)
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return response.writeHead(405).end()
  }
  if (path === '/healthz') {
    return response.writeHead(200, { 'Content-Type': 'text/plain' }).end('healthy\n')
  }
  const file = path === '/' ? 'index.html' : path?.slice(1)
  const contentType = contentTypes.get(file?.split('.').at(-1))
  if (!files.has(file) || !contentType) return response.writeHead(404).end()
  response.writeHead(200, { 'Content-Type': contentType, 'X-Content-Type-Options': 'nosniff' })
  if (request.method === 'HEAD') return response.end()
  const stream = createReadStream(new URL(file, root))
  stream.on('error', () => response.destroy())
  stream.pipe(response)
})
const port = Number(process.env.PORT ?? '8080')
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid Cloud Studio port.')
server.listen(port, '0.0.0.0')
process.on('SIGTERM', () => {
  proxy?.kill()
  server.close()
})
