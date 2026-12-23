import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sha, repository, stable as versionPattern } from './studio-update-release.mjs'
import { setTimeout as delay } from 'node:timers/promises'

const idPattern = /^[a-f0-9-]{36}$/
const inProgress = new Set(['installing', 'restarting', 'checking', 'rolling-back'])
async function save(path, receipt) {
  await writeFile(path + '.tmp', JSON.stringify(receipt), { mode: 0o600 })
  await rename(path + '.tmp', path)
}

export function localStudioUpgrade({ stateRoot, version }) {
  const directory = join(stateRoot, 'local-upgrades')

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
    // A publication is evidence only. Installation requires a separate local decision.
    return receipt(idea.id)
  }

  return { consider, receipt }
}

export async function restart(path, previous, next, port, parent, start = spawn) {
  const record = JSON.parse(await readFile(path, 'utf8'))
  const publish = (status, error) => save(path, { ...record, status, error })
  const env = { ...process.env }
  delete env.FORGEGENTIC_STUDIO_RUNTIME
  const token = randomUUID()
  env.FORGEGENTIC_LOCAL_RESTART_TOKEN = token
  if (record.transaction) env.FORGEGENTIC_UPDATE_TRANSACTION = record.transaction

  function launch(executable, environment) {
    const child = start(executable, ['studio', '--port', port], { env: environment, detached: true, stdio: 'ignore', windowsHide: true })
    child.on('error', () => {})
    return child
  }

  async function probe(expected, commit = false) {
    const response = await fetch('http://127.0.0.1:' + port + '/api/v1/studio-update', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'x-studio-ready': commit ? '1' : '0' },
      redirect: 'error', signal: AbortSignal.timeout(60000)
    })
    const data = await response.json()
    if (!response.ok || data.version !== expected || data.running !== expected || data.stateRoot !== record.stateRoot ||
        data.engineHash !== (expected === record.version ? record.expected : record.previousHash) ||
        data.fingerprint !== record.fingerprint) throw Error('Instance or data mismatch.')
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
        if (record.transaction) return await probe(expected)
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
  if (record.transaction && sha(await readFile(previous).catch(() => Buffer.alloc(0))) !== record.previousHash) {
    await publish('failed', 'Previous release changed. Restore the verified backup manually.')
    return
  }
  const valid = !record.transaction || sha(await readFile(next).catch(() => Buffer.alloc(0))) === record.expected
  const upgraded = valid ? launch(next, env) : {}
  try {
    await ready(upgraded, record.version, false)
    await publish('checking')
    await ready(upgraded, record.version, true)
    if (record.transaction) await probe(record.version, true)
    await save(join(dirname(path), 'current.json'), next)
    await publish('implemented')
    upgraded.unref()
  } catch {
    await publish('rolling-back').catch(() => {})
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
    if (upgraded.pid && upgraded.exitCode === null && !upgraded.signalCode) {
      await publish('failed', 'Could not stop the new listener. Stop Studio before restoring the previous release.')
      return
    }
    const rollback = launch(previous, env)
    try {
      await ready(rollback, record.previousVersion, true)
      if (record.transaction) {
        await probe(record.previousVersion, true)
        if (dirname(dirname(previous)) === dirname(path)) await save(join(dirname(path), 'current.json'), previous)
      }
      await publish('rolled-back', 'The new version failed its smoke test. The previous Studio was restored.')
    } catch {
      await publish('failed', 'The new version failed and Studio could not confirm rollback.')
    } finally {
      rollback.unref()
    }
  }
}

if (process.argv[2] === '--restart' && process.argv[1] === fileURLToPath(import.meta.url)) {
  await restart(...process.argv.slice(3,8))
}
