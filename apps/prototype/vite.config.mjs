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
  return { name: 'forgegentic-evaluator', configureServer: install, configurePreviewServer: install }
}

// Accept old local launch settings while installed bootstrap releases are still in use.
function setting(name) {
  return process.env['FORGEGENTIC_' + name] ?? process.env['FORGENTIC_' + name]
}

export default defineConfig(async () => {
  const executable = setting('ENGINE')
  if (executable && !isAbsolute(executable)) throw new Error('FORGEGENTIC_ENGINE must be an absolute path')
  const reviewRun = setting('REVIEW_RUN')
  if (reviewRun && !isAbsolute(reviewRun)) throw new Error('FORGEGENTIC_REVIEW_RUN must be an absolute path')
  const integrationRun = setting('INTEGRATION_RUN')
  if (integrationRun && (!isAbsolute(integrationRun) || !executable)) {
    throw new Error('FORGEGENTIC_INTEGRATION_RUN requires an absolute path and FORGEGENTIC_ENGINE')
  }
  const studio = setting('STUDIO_ROOT')
  let studioPlugin
  if (studio) {
    const listed = setting('STUDIO_REPOSITORIES')
    const configured = listed ? JSON.parse(listed) : [setting('STUDIO_REPOSITORY')]
    const engine = setting('STUDIO_ENGINE')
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
    const url = process.env.FORGEGENTIC_DATABASE_URL
    const historyRepository = process.env.FORGEGENTIC_GITHUB_STATE_REPOSITORY
    let store
    let checkout
    let workspaceRepositories = repositories
    if (historyRepository) {
      if (url || repositories.length !== 1) throw new Error('Select only GitHub history and one local checkout.')
      const { githubStudioStore, githubWorkspaceIdentity } = await import('./github-store.mjs')
      workspaceRepositories = [githubWorkspaceIdentity(process.env.FORGEGENTIC_WORKSPACE_GITHUB)]
      checkout = repositories[0]
      store = await githubStudioStore({
        repository: historyRepository, attachmentRoot: githubWorkspaceIdentity(historyRepository) === workspaceRepositories[0] ? stateRoot : undefined,
        branch: process.env.FORGEGENTIC_GITHUB_STATE_BRANCH,
        allowPublic: process.env.FORGEGENTIC_GITHUB_STATE_ALLOW_PUBLIC === '1',
      })
    } else if (url) {
      const { postgresStudioStore } = await import('./postgres-store.mjs')
      store = await postgresStudioStore({ engine, namespace: process.env.FORGEGENTIC_DATABASE_NAMESPACE, url })
    } else {
      const { fileStudioStore } = await import('./product-store.mjs')
      store = fileStudioStore(stateRoot)
    }
    studioPlugin = studioBridge({ stateRoot, repositories: workspaceRepositories, checkout, engine, store, enableGitHubSetup: !url && !historyRepository,
      docker: setting('STUDIO_DOCKER') === '1' })
  }
  return { plugins: [
    {
      name: 'studio-development-version',
      configureServer(server) {
        server.middlewares.use('/api/v1/studio-update', (_, response) => {
          response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          response.end(JSON.stringify({ mode: 'Source checkout', blocked: 'Source checkout. Update the checkout separately and restart the development server.' }))
        })
      },
    },
    ...(executable ? [evaluatorBridge(executable)] : []),
    ...(studioPlugin ? [studioPlugin] : []),
    ...(integrationRun ? [integrationBridge(executable, integrationRun)] : []),
    ...(reviewRun ? [reviewBridge(reviewRun)] : []),
  ] }
})
