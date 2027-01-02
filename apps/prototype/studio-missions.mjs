import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
export function missionReader(engine, selected) {
  const pending = new Map()
  return async function read(request, response) {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Content-Type', 'application/json')
    if (request.method !== 'GET') return response.writeHead(405).end()
    const product = request.headers['x-forgegentic-product']
    if (!selected || request.headers['x-forgegentic-workspace'] !== encodeURIComponent(selected) ||
        (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin') ||
        (request.headers.origin && request.headers.origin !== 'http://' + request.headers.host) ||
        typeof product !== 'string' || !/^[\w-]{1,128}$/.test(product)) return response.writeHead(403).end()
    try {
      if (!pending.has(product)) {
        if (pending.size >= 2) return response.writeHead(503).end()
        const status = exec(engine, ['studio-missions', selected, product], { timeout: 30000, maxBuffer: 262144 })
        pending.set(product, status.finally(() => pending.delete(product)))
      }
      const {stdout} = await pending.get(product)
      const rows = JSON.parse(stdout).map(({idea,phase,attempt,subject,commit,mission,proposal}) => ({idea,phase,attempt,subject,commit,mission,proposal}))
      response.end(JSON.stringify(rows))
    } catch { response.writeHead(409).end() }
  }
}
