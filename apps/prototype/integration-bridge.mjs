import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { openSync, closeSync } from 'node:fs'
import { join } from 'node:path'

const exec = promisify(execFile)

export function integrationBridge(executable, run) {
  function install(server) {
    server.middlewares.use('/api/v1/integration', async (request, response) => {
      const send = (status, payload) => {
        response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        response.end(JSON.stringify(payload))
      }
      const port = request.socket.localPort
      if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(request.headers.host) ||
          !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress)) return send(403, {})
      if (!['', '/'].includes(request.url)) return send(404, {})
      try {
        if (request.method === 'GET') {
          const { stdout } = await exec(executable, ['integration-status', run], { timeout: 10000, maxBuffer: 8 * 1024 * 1024 })
          return send(200, JSON.parse(stdout))
        }
        if (request.method !== 'POST') return send(405, {})
        if (request.headers.origin !== `http://${request.headers.host}` ||
            request.headers['content-type'] !== 'application/json') return send(403, {})
        request.setEncoding('utf8')
        let body = ''
        for await (const chunk of request.iterator({ destroyOnReturn: false })) {
          body += chunk
          if (Buffer.byteLength(body) > 8192) {
            request.resume()
            return send(413, {})
          }
        }
        const log = openSync(join(run, 'advance.log'), 'a', 0o600)
        try {
          await new Promise((resolve, reject) => {
            const process = execFile(executable, ['integration-decision', run], { timeout: 10000 },
              (error, _stdout, stderr) => error ? reject(new Error(stderr.trim() || 'Decision could not be recorded.')) : resolve())
            process.stdin.on('error', () => {})
            process.stdin.end(body)
          })
          const advancement = spawn(executable, ['advance', run], { stdio: ['ignore', log, log] })
          advancement.on('error', error => server.config.logger.error(error.message))
          advancement.unref()
          return send(202, { recorded: true })
        } finally {
          closeSync(log)
        }
      } catch (error) {
        return send(request.method === 'POST' ? 409 : 502, {
          error: request.method === 'POST' ? error.message : 'Integration run unavailable.',
        })
      }
    })
  }
  return { name: 'forgegentic-integration', configureServer: install, configurePreviewServer: install }
}
