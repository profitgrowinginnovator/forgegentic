import { createHash, verify } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
function requireValid(ok, message) {
  if (!ok) throw new Error(message)
}

// Only inspect operator-owned snapshots. Never follow a project-provided path.
async function read(dir, name, limit = 256 * 1024) {
  requireValid(typeof name === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(name), 'Unsafe filename')
  const file = await open(join(dir, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    requireValid(stat.isFile() && stat.uid === process.getuid() && !(stat.mode & 0o022) && stat.size <= limit && stat.nlink === 1, 'Invalid snapshot file')
    const bytes = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      requireValid(bytesRead, 'Snapshot changed')
      offset += bytesRead
    }
    requireValid((await file.stat()).size === offset, 'Snapshot changed')
    return bytes
  } finally { await file.close() }
}

export async function inspectExtensions(stateRoot) {
  const dir = join(stateRoot, 'extensions')
  let stat
  try { stat = await lstat(dir) } catch (error) {
    if (error.code === 'ENOENT') return { status: 'unconfigured' }
    throw error
  }
  requireValid(stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o022), 'Unsafe profile directory')
  const pin = (await read(dir, 'deployment.sha256', 65)).toString().trim()
  const bytes = await read(dir, 'deployment.json')
  requireValid(pin === digest(bytes), 'Deployment pin mismatch')
  const deployment = JSON.parse(bytes)
  const routes = Object.entries(deployment.routes)
  requireValid(routes.length && routes.length <= 32, 'Invalid route count')
  const extensions = []
  const hashes = new Map()
  for (const [name, route] of routes) {
    const signed = JSON.parse(await read(dir, route.release))
    const key = deployment.trust_roots[signed.key_id]
    const now = Date.now()
    requireValid(key?.revoked === false && Number.isSafeInteger(key.valid_until_unix_ms) &&
      key.valid_until_unix_ms > now && /^[a-f0-9]{64}$/.test(key.public_key), 'Signer unavailable or revoked')
    const der = Buffer.from('302a300506032b6570032100' + key.public_key, 'hex')
    requireValid(typeof signed.manifest === 'string' && /^[a-f0-9]{128}$/.test(signed.signature) &&
      verify(null, Buffer.from(signed.manifest), { key: der, format: 'der', type: 'spki' },
        Buffer.from(signed.signature, 'hex')), 'Invalid release signature')
    const m = JSON.parse(signed.manifest)
    requireValid(m.schema === 1 && m.abi === 'fastgentic:runtime/application@0.1.0' &&
      m.tenant === 'local' && m.capability === name && typeof m.contract === 'string' &&
      Number.isSafeInteger(m.valid_until_unix_ms) && m.valid_until_unix_ms > now &&
      Array.isArray(m.max_grants) && m.max_grants.every(g => typeof g === 'string'), 'Invalid release manifest')
    if (!hashes.has(route.component)) hashes.set(route.component, digest(await read(dir, route.component, 64 * 1024 * 1024)))
    requireValid(m.sha256 === hashes.get(route.component), 'Component digest mismatch')
    extensions.push({ name, contract: m.contract, sha256: m.sha256, signer: digest(der), grants: m.max_grants,
      expires: Math.min(m.valid_until_unix_ms, key.valid_until_unix_ms) })
  }
  return { status: 'inspected', pin, extensions }
}

export async function extensionResponse(request, response, selected, stateRoot) {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Content-Type', 'application/json')
  if (request.method !== 'GET') return response.writeHead(405).end()
  if (!selected || request.headers['x-forgegentic-workspace'] !== encodeURIComponent(selected) ||
      (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin')) {
    return response.writeHead(403).end()
  }
  try { response.end(JSON.stringify(await inspectExtensions(stateRoot))) }
  catch { response.writeHead(409).end(JSON.stringify({ status: 'blocked' })) }
}
