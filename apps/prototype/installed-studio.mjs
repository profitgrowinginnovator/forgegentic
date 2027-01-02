import {restoreRegentic} from "./studio-release-evidence.mjs"
import { installReleaseSDK, runtimeLock } from './studio-acceptance.mjs'
import { missionReader } from "./studio-missions.mjs"
import { ownerResponse } from "./studio-extension-owner.mjs"
import { extensionResponse } from "./studio-extensions.mjs"
import { createReadStream } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { isAbsolute, sep } from 'node:path'
import { fileStudioStore } from './product-store.mjs'
import { localStudioUpgrade } from './studio-local-upgrade.mjs'
import { studioUpdates } from './studio-updates.mjs'
import { studioBridge } from './studio-bridge.mjs'

const { FORGEGENTIC_STUDIO_ENGINE: engine, FORGEGENTIC_STUDIO_ROOT: stateRoot } = process.env
const port = Number(process.env.FORGEGENTIC_STUDIO_PORT)
if (!engine || !stateRoot || !isAbsolute(engine) || !isAbsolute(stateRoot) ||
    !Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Start installed Studio with forgegentic dev.')
}

const root = new URL('./dist/', import.meta.url)
const files = new Set((await readdir(root, { recursive: true })).map(file => file.split(sep).join('/')))
if (!files.has('index.html')) throw new Error('Installed Studio frontend is missing.')
const contentTypes = new Map([
  ['html', 'text/html; charset=utf-8'], ['js', 'text/javascript; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'], ['png', 'image/png'], ['ico', 'image/x-icon'],
  ['svg', 'image/svg+xml'], ['woff2', 'font/woff2'],
])

const version = (await readFile(new URL('./version.txt', import.meta.url), 'utf8')).trim()
await installReleaseSDK(stateRoot,version,await runtimeLock()).catch(error=>console.warn('Validator registration failed',error.message))
const localUpgrade = localStudioUpgrade({ stateRoot, version })
const updates = await studioUpdates({ engine, stateRoot, port, version, releaseBusy: () => bridge.releaseBusy(), inspect: verify => bridge.inspectWork(verify), shutdown: () => {
  server.close(() => process.exit(0))
  server.closeAllConnections()
} })
const restartToken = process.env.FORGEGENTIC_LOCAL_RESTART_TOKEN
delete process.env.FORGEGENTIC_LOCAL_RESTART_TOKEN
delete process.env.FORGEGENTIC_UPDATE_TRANSACTION
let studio
const selected = process.env.FORGEGENTIC_SELECTED_REPOSITORY
await restoreRegentic(stateRoot,selected).catch(error=>console.warn("Regentic recovery failed",error.message))
const readMissions = missionReader(engine, selected)
delete process.env.FORGEGENTIC_SELECTED_REPOSITORY
const bridge = studioBridge({ updates, repositories: selected ? [selected] : [], stateRoot, engine, localUpgrade: selected ? undefined : localUpgrade, docker: process.env.FORGEGENTIC_STUDIO_DOCKER === '1', store: fileStudioStore(stateRoot, Boolean(selected)), enableGitHubSetup: !selected })
bridge.configureServer({ middlewares: { use: (_, handler) => { studio = handler } } })

const server = createServer((request, response) => {
  if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host)) {
    return response.writeHead(403).end()
  }
  const path = request.url?.split('?', 1)[0]
  if (path === "/api/v1/studio-missions") {
    void readMissions(request, response).catch(() => response.destroy())
    return
  }
  if (path === "/api/v1/extension-owner") {
    if (updates.paused) return response.writeHead(503).end()
    void updates.run(() => ownerResponse(request, response, selected, engine)).catch(() => response.destroy())
    return
  }
  if (path === "/api/v1/extensions") {
    void extensionResponse(request, response, selected, stateRoot).catch(() => response.destroy())
    return
  }
  if (path === '/api/v1/local-restart' && request.method === 'POST' && restartToken &&
      request.headers.authorization === 'Bearer ' + restartToken) {
    response.writeHead(204).end(() => {
      server.close(() => process.exit(0))
      server.closeAllConnections()
    })
    return
  }
  if (path === '/api/v1/studio-update') {
    void updates.handle(request, response).catch(() => response.destroy())
    return
  }
  if (path === '/api/v1/studio' || path === '/api/v1/studio/') {
    if (updates.paused) return response.writeHead(503, { 'Retry-After': '2' }).end()
    request.url = '/'
    void updates.run(() => studio(request, response)).catch(() => response.destroy())
    return
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return response.writeHead(405).end()
  const file = path === '/' ? 'index.html' : path?.slice(1)
  const contentType = contentTypes.get(file?.split('.').at(-1))
  if (!files.has(file) || !contentType) return response.writeHead(404).end()
  response.writeHead(200, {
    'Content-Security-Policy': "frame-src 'self'; frame-ancestors 'none'",
    'X-Forgegentic-Version': version, 'Content-Type': contentType, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache',
  })
  if (request.method === 'HEAD') return response.end()
  const stream = createReadStream(new URL(file, root))
  stream.on('error', () => response.destroy())
  stream.pipe(response)
})
server.listen(port, '127.0.0.1', () => {
  console.log(`Forgegentic Studio: http://127.0.0.1:${port}/`)
  console.log(`Workspace state: ${stateRoot}`)
})
