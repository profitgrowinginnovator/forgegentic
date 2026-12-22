import { randomUUID } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

const exec = promisify(execFile)
const repository = 'https://github.com/profitgrowinginnovator/forgegentic'
const versionPattern = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/
const idPattern = /^[a-f0-9-]{36}$/
const inProgress = new Set(['installing', 'restarting', 'checking', 'rolling-back'])
const binary = process.platform === 'win32' ? 'forgegentic.exe' : 'forgegentic'

function newer(target, installed) {
  const current = installed.split('.').map(Number)
  const next = target.split('.').map(Number)
  const difference = next.findIndex((part, index) => part !== current[index])
  return difference >= 0 && next[difference] > current[difference]
}

async function save(path, receipt) {
  await writeFile(path + '.tmp', JSON.stringify(receipt), { mode: 0o600 })
  await rename(path + '.tmp', path)
}

export function localStudioUpgrade({ engine, stateRoot, port, version, shutdown }) {
  const directory = join(stateRoot, 'local-upgrades')
  let active = false

  async function receipt(ideaId) {
    if (!idPattern.test(ideaId)) return
    try {
      const record = JSON.parse(await readFile(join(directory, ideaId + '.json'), 'utf8'))
      return inProgress.has(record.status) && Date.now() - record.startedAt > 15 * 60 * 1000
        ? { ...record, status: 'failed', error: 'The local upgrade was interrupted.' }
        : record
    }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }

  async function consider(project, idea, release) {
    if (project !== repository || release.status !== 'released' || release.trigger !== 'git_tag' ||
        !idPattern.test(idea.id) || !versionPattern.test(release.version) || !versionPattern.test(version) ||
        typeof release.revision !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(release.revision) ||
        release.evidence !== repository + '/releases/tag/v' + release.version) return
    const previous = await receipt(idea.id)
    if (previous?.revision === release.revision || active || !newer(release.version, version)) return previous

    active = true
    const path = join(directory, idea.id + '.json')
    const record = { ideaId: idea.id, productId: idea.productId, version: release.version,
      previousVersion: version, prototypeDigest: idea.prototype?.digest, revision: release.revision, startedAt: Date.now(), status: 'installing' }
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      const entries = await readdir(directory)
      for (const entry of entries) {
        if (!entry.endsWith('.json') || !idPattern.test(entry.slice(0, -5))) continue
        if (inProgress.has((await receipt(entry.slice(0, -5)))?.status)) {
          active = false
          return
        }
      }
      await save(path, record)
    } catch (error) {
      active = false
      throw error
    }
    void install(path, record).catch(error => console.error('Local Studio upgrade:', error.message))
    return record
  }

  async function install(path, record) {
    try {
      const destination = await mkdtemp(join(directory, 'bin-'))
      await exec('cargo', ['binstall', '--no-confirm', '--disable-strategies', 'quick-install,compile',
        '--version', '=' + record.version, '--install-path', destination, 'forgegentic'], { timeout: 300000 })
      const next = join(destination, binary)
      const { stdout } = await exec(next, ['--version'], { timeout: 10000 })
      if (stdout.trim() !== 'forgegentic ' + record.version) throw new Error('Installed executable has an unexpected version.')
      await save(path, { ...record, status: 'restarting' })
      const worker = spawn(process.execPath, [fileURLToPath(import.meta.url), '--restart', path, engine, next, String(port), String(process.pid)],
        { detached: true, stdio: 'ignore', windowsHide: true })
      await new Promise((resolve, reject) => { worker.once('spawn', resolve); worker.once('error', reject) })
      worker.unref()
      shutdown()
    } catch (error) {
      active = false
      await save(path, { ...record, status: 'failed', error: error.killed ? 'Installation timed out.' :
        error.code === 'ENOENT' ? 'Cargo or cargo-binstall is unavailable.' : 'Could not install and verify the published executable.' })
    }
  }

  return { consider, receipt }
}

async function restart(path, previous, next, port, parent) {
  const record = JSON.parse(await readFile(path, 'utf8'))
  const publish = (status, error) => save(path, { ...record, status, error })
  const env = { ...process.env }
  delete env.FORGEGENTIC_STUDIO_RUNTIME
  const token = randomUUID()
  env.FORGEGENTIC_LOCAL_RESTART_TOKEN = token

  function launch(executable, environment) {
    const child = spawn(executable, ['studio', '--port', port], { env: environment, detached: true, stdio: 'ignore', windowsHide: true })
    child.on('error', () => {})
    return child
  }

  async function ready(child, expected, checkWorkspace) {
    const origin = 'http://127.0.0.1:' + port
    for (let attempt = 0; attempt < (checkWorkspace ? 5 : 45); attempt++) {
      if (!child.pid || child.exitCode !== null || child.signalCode) break
      try {
        const page = await fetch(origin + '/', { signal: AbortSignal.timeout(1000) })
        if (!page.ok || expected && page.headers.get('x-forgegentic-version') !== expected) throw new Error()
        if (!checkWorkspace) { await page.body.cancel(); return }
        const html = await page.text()
        const entry = html.match(/<script\b[^>]*\bsrc="(\/assets\/[^"]+)"/)?.[1]
        if (!entry) throw new Error()
        const asset = await fetch(origin + entry, { signal: AbortSignal.timeout(3000) })
        await asset.body.cancel()
        if (!asset.ok) throw new Error()
        const response = await fetch(origin + '/api/v1/studio', { signal: AbortSignal.timeout(60000) })
        if (!response.ok) throw new Error()
        const state = await response.json()
        if (state.products.some(item => item.id === record.productId) &&
            state.ideas.some(item => item.id === record.ideaId && item.productId === record.productId)) return
      } catch { /* Studio may still be starting. */ }
      await delay(1000)
    }
    throw new Error('Studio did not pass its local smoke test.')
  }

  for (let attempt = 0; attempt < 30; attempt++) {
    try { process.kill(Number(parent), 0) }
    catch (error) { if (error.code === 'ESRCH') break; throw error }
    if (attempt === 29) { await publish('failed', 'The previous Studio did not stop.'); return }
    await delay(500)
  }
  const upgraded = launch(next, env)
  try {
    await ready(upgraded, record.version, false)
    await publish('checking')
    await ready(upgraded, record.version, true)
    await save(join(dirname(path), 'current.json'), next)
    await publish('implemented')
    upgraded.unref()
  } catch {
    await publish('rolling-back')
    if (upgraded.pid && upgraded.exitCode === null && !upgraded.signalCode) {
      const exited = new Promise(resolve => upgraded.once('exit', resolve))
      try {
        const response = await fetch('http://127.0.0.1:' + port + '/api/v1/local-restart', {
          method: 'POST', headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(2000),
        })
        if (response.status !== 204) upgraded.kill()
      } catch { upgraded.kill() }
      await Promise.race([exited, delay(5000, undefined, { ref: false })])
    }
    const rollback = launch(previous, { ...process.env, FORGEGENTIC_LOCAL_RESTART_TOKEN: token })
    try {
      await ready(rollback, undefined, true)
      await publish('rolled-back', 'The new version failed its smoke test. The previous Studio was restored.')
    } catch {
      await publish('failed', 'The new version failed and Studio could not confirm rollback.')
    } finally {
      rollback.unref()
    }
  }
}

if (process.argv[2] === '--restart' && process.argv[1] === fileURLToPath(import.meta.url)) {
  await restart(...process.argv.slice(3))
}
