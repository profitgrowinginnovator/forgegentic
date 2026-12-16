import { execFile } from 'node:child_process'
import { isAbsolute, resolve, sep } from 'node:path'
import { defineConfig } from 'vite'
import { integrationBridge } from './integration-bridge.mjs'
import { reviewBridge } from './review-bridge.mjs'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'

function evaluatorBridge(executable) {
  const maxBytes = 64 * 1024
  let active = 0
  function install(server) {
    server.middlewares.use('/api/v1/evaluate', async (request, response) => {
      function send(status, body) {
        response.writeHead(status, { 'Content-Type': 'application/json' })
        response.end(body)
      }
      if (request.url !== '/' && request.url !== '') return send(404, '{}')
      if (request.method !== 'POST') return send(405, '{}')
      if (active >= 4) return send(503, '{}')
      active++
      try {
        const chunks = []
        let bytes = 0
        for await (const chunk of request.iterator({ destroyOnReturn: false })) {
          bytes += chunk.length
          if (bytes > maxBytes) {
            request.resume()
            return send(413, '{}')
          }
          chunks.push(chunk)
        }
        await new Promise(resolve => {
          const child = execFile(executable, [], { timeout: 3000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
            try {
              const result = JSON.parse(stdout)
              if (result?.version === 1 && !error && Array.isArray(result.steps) && Array.isArray(result.events)) {
                send(200, stdout)
              } else if (result?.version === 1 && error?.code === 2 &&
                ['INVALID_JSON', 'INVALID_REQUEST', 'INVALID_WORKFLOW', 'INVALID_DECISION'].includes(result.error?.code)) {
                send(400, stdout)
              } else {
                send(502, '{}')
              }
            } catch {
              send(502, '{}')
            } finally {
              resolve()
            }
          })
          child.stdin.on('error', () => {}) // The callback handles early process exit.
          child.stdin.end(Buffer.concat(chunks))
        })
      } catch {
        if (!response.headersSent) send(502, '{}')
      } finally {
        active--
      }
    })
  }
  return { name: 'forgentic-evaluator', configureServer: install, configurePreviewServer: install }
}

export default defineConfig(async () => {
  const executable = process.env.FORGENTIC_ENGINE
  if (executable && !isAbsolute(executable)) throw new Error('FORGENTIC_ENGINE must be an absolute path')
  const reviewRun = process.env.FORGENTIC_REVIEW_RUN
  if (reviewRun && !isAbsolute(reviewRun)) throw new Error('FORGENTIC_REVIEW_RUN must be an absolute path')
  const integrationRun = process.env.FORGENTIC_INTEGRATION_RUN
  if (integrationRun && (!isAbsolute(integrationRun) || !executable)) {
    throw new Error('FORGENTIC_INTEGRATION_RUN requires an absolute path and FORGENTIC_ENGINE')
  }
  const studio = process.env.FORGENTIC_STUDIO_ROOT
  let studioPlugin
  if (studio) {
    const listed = process.env.FORGENTIC_STUDIO_REPOSITORIES
    const configured = listed ? JSON.parse(listed) : [process.env.FORGENTIC_STUDIO_REPOSITORY]
    const engine = process.env.FORGENTIC_STUDIO_ENGINE
    if (!Array.isArray(configured) || !configured.length ||
        ![studio, engine, ...configured].every(value => typeof value === 'string' && isAbsolute(value)) ||
        !existsSync(engine)) {
      throw new Error('Studio requires an installed engine, allowed repositories and an external state directory')
    }
    const repositories = [...new Set(configured.map(path => realpathSync(path)))]
    const matchesRepository = path => repositories.some(repo => path === repo || path.startsWith(repo + sep))
    if (matchesRepository(resolve(studio))) throw new Error('Studio state must be outside its managed repositories')
    mkdirSync(studio, { recursive: true, mode: 0o700 })
    const stateRoot = realpathSync(studio)
    if (matchesRepository(stateRoot)) throw new Error('Studio state must resolve outside its managed repositories')
    const { studioBridge } = await import('./studio-bridge.mjs')
    studioPlugin = studioBridge({ stateRoot, repositories, engine, docker: process.env.FORGENTIC_STUDIO_DOCKER === '1' })
  }
  return { plugins: [
    ...(executable ? [evaluatorBridge(executable)] : []),
    ...(studioPlugin ? [studioPlugin] : []),
    ...(integrationRun ? [integrationBridge(executable, integrationRun)] : []),
    ...(reviewRun ? [reviewBridge(reviewRun)] : []),
  ] }
})
