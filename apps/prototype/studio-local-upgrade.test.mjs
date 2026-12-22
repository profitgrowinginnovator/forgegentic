import { localStudioUpgrade } from './studio-local-upgrade.mjs'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { test, expect } from 'vitest'

const supervisor = fileURLToPath(new URL('./studio-local-upgrade.mjs', import.meta.url))
const receipt = { ideaId: 'idea', productId: 'workspace', version: '0.3.6' }

test.runIf(process.platform !== 'win32').each([true, false])(
  'the restart worker preserves the workspace and records the outcome (healthy upgrade: %s)',
  async healthy => {
    const root = await mkdtemp(join(tmpdir(), 'forgegentic-upgrade-test-'))
    const portReservation = createServer()
    portReservation.listen(0, '127.0.0.1')
    await once(portReservation, 'listening')
    const { port } = portReservation.address()
    await new Promise(resolve => portReservation.close(resolve))
    const childPids = join(root, 'pids')
    const state = join(root, 'idea.json')
    const oldExecutable = join(root, 'old')
    const newExecutable = join(root, 'new')
    const previous = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'])
    const stopped = once(previous, 'exit')
    previous.kill()
    await stopped
    try {
      await writeFile(state, JSON.stringify(receipt))
      for (const [path, version, hasWorkspace] of [[oldExecutable, '0.3.5', true], [newExecutable, '0.3.6', healthy]]) {
        await writeFile(path, '#!' + process.execPath + '\n' + `
          const http = require('node:http')
          const fs = require('node:fs')
          fs.appendFileSync(${JSON.stringify(childPids)}, process.pid + '\\n')
          const server = http.createServer((request, response) => {
            if (request.url === '/api/v1/local-restart') {
              response.writeHead(204).end(() => process.exit(0))
            } else if (request.url === '/api/v1/studio') {
              response.end(JSON.stringify({ products: ${hasWorkspace} ? [{id:'workspace'}] : [], ideas: [{id:'idea', productId:'workspace'}] }))
              if (!${hasWorkspace}) setTimeout(() => process.exit(1), 100)
            } else {
              response.writeHead(200, {'X-Forgegentic-Version': '${version}'})
              response.end('<script src="/assets/app.js"></script>')
            }
          })
          server.listen(${port}, '127.0.0.1')
        `, { mode: 0o700 })
      }
      const worker = spawn(process.execPath, [supervisor, '--restart', state, oldExecutable, newExecutable, String(port), String(previous.pid)])
      const [exit] = await once(worker, 'exit')
      expect(exit).toBe(0)
      expect(JSON.parse(await readFile(state, 'utf8')).status).toBe(healthy ? 'implemented' : 'rolled-back')
      if (healthy) expect(JSON.parse(await readFile(join(root, 'current.json'), 'utf8'))).toBe(newExecutable)
      else await expect(readFile(join(root, 'current.json'))).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      const pids = await readFile(childPids, 'utf8').catch(() => '')
      for (const pid of pids.trim().split('\n').filter(Boolean)) {
        try { process.kill(Number(pid)) } catch (error) { if (error.code !== 'ESRCH') throw error }
      }
      await rm(root, { recursive: true, force: true })
    }
  }, 15000,
)

test.each([40, 64, 41, 63, 65])('checks the full release revision (%i characters) before matching an installation', async length => {
  const root = await mkdtemp(join(tmpdir(), 'forgegentic-release-'))
  const repository = 'https://github.com/profitgrowinginnovator/forgegentic'
  const idea = { id: '00000000-0000-4000-8000-000000000001', productId: 'workspace' }
  const revision = 'a'.repeat(length)
  const installed = { revision, status: 'implemented' }
  try {
    const directory = root
    await mkdir(join(directory, 'local-upgrades'))
    await writeFile(join(directory, 'local-upgrades', idea.id + '.json'), JSON.stringify(installed))
    const upgrade = localStudioUpgrade({ stateRoot: directory, version: '0.3.7' })
    const result = await upgrade.consider(repository, idea, {
      status: 'released', trigger: 'git_tag', version: '0.3.7', revision,
      evidence: repository + '/releases/tag/v0.3.7',
    })
    expect(result).toEqual([40, 64].includes(length) ? installed : undefined)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
