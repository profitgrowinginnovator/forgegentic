import { execFile } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
export async function ownerResponse(request, response, selected, engine) {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Content-Type', 'application/json')
  if (!selected || request.headers['x-forgegentic-workspace'] !== encodeURIComponent(selected) ||
    request.headers.origin && request.headers.origin !== 'http://' + request.headers.host ||
    request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin') {
    return response.writeHead(403).end()
  }
  const invoke = async (...args) => {
    const { stdout } = await exec(engine, args, { timeout: 30000, maxBuffer: 16384 })
    return JSON.parse(stdout)
  }
  try {
    if (request.method === 'GET') {
      return response.end(JSON.stringify(await invoke('extension-status', selected)))
    }
    if (request.method !== 'POST') return response.writeHead(405).end()
    if (!request.headers.origin || request.headers['content-type'] !== 'application/json') {
      return response.writeHead(403).end()
    }
    const chunks = []
    let size = 0
    for await (const chunk of request) {
      size += chunk.length
      if (size > 2_200_000) return response.writeHead(413).end()
      chunks.push(chunk)
    }
    const { decision, signature } = JSON.parse(Buffer.concat(chunks))
    if (typeof decision !== 'string' || typeof signature !== 'string' ||
        !signature.startsWith('-----BEGIN SSH SIGNATURE-----') ||
        JSON.parse(decision).schema !== 'forgegentic-extension-v1') {
      return response.writeHead(400).end()
    }
    const dir = await mkdtemp(join(tmpdir(), 'fg-extension-'))
    try {
      const file = join(dir, 'request.json')
      await writeFile(file, decision, { mode: 0o600 })
      await writeFile(file + '.sig', signature, { mode: 0o600 })
      const result = await invoke('extension-apply', selected, file, file + '.sig')
      return response.end(JSON.stringify(result))
    } finally { await rm(dir, { recursive:true, force:true }) }
  } catch {
    if (!response.headersSent) response.writeHead(409).end(JSON.stringify({ status: 'blocked' }))
  }
}
