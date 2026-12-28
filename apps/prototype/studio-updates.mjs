import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, realpath, writeFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawn } from 'node:child_process'
import { binary, compare, stable, marker, targetFor, sha, discover, stage, artifactHash,
  requireUpdate, UpdateError, verifyEngine } from './studio-update-release.mjs'

const worker = fileURLToPath(new URL('./studio-local-upgrade.mjs', import.meta.url))

async function supervise(args) {
  const child = spawn(process.execPath, [worker, '--restart', ...args], { detached: true, stdio: 'ignore', windowsHide: true })
  await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject) })
  child.unref()
}

function diagnostic(error) {
  if (error instanceof UpdateError) return error.message
  if (['EPERM','EACCES','EROFS'].includes(error.code)) return 'Check write and execute permissions in your user installation. Do not elevate privileges.'
  if (error.code === 'ENOENT') return 'Check your Cargo home, cargo-binstall installation and executable path.'
  return 'Could not verify the update. Check connectivity, cargo-binstall and the official release, then retry.'
}

export async function studioUpdates({ engine, stateRoot, version, port, shutdown, inspect, releaseBusy = () => false,
  env = process.env, services = { discover, stage, artifactHash, supervise, verifyEngine } }) {
  const root = join(stateRoot, 'local-upgrades')
  const path = join(root, 'update.json')
  const target = targetFor(process.platform, process.arch)
  const running = env.FORGEGENTIC_ENGINE_VERSION
  const original = await readFile(engine).catch(() => Buffer.alloc(0))
  const cargo = await realpath(env.CARGO_HOME || join(homedir(), '.cargo')).catch(() => undefined)
  const mode = env.FORGEGENTIC_ENGINE_BUNDLED !== '1' ? 'External runtime' : dirname(dirname(engine)) === root ? 'Managed Studio' :
    cargo && engine === join(cargo, 'bin', binary) ? 'Cargo home' : 'Standalone bundle'
  const baseline = marker(original)
  const supported = target && baseline?.target === target && baseline.storage === '1' &&
    env.FORGEGENTIC_ENGINE_TARGET === target && env.FORGEGENTIC_ENGINE_BUNDLED === '1' &&
    version === running && stable.test(version) && baseline.version === version
  let busy = false
  let requests = 0
  let offer
  let progress
  let lastError
  const token = env.FORGEGENTIC_LOCAL_RESTART_TOKEN
  const transaction = env.FORGEGENTIC_UPDATE_TRANSACTION
  let starting = !!token && !!transaction

  async function receipt() {
    try { return JSON.parse(await readFile(path, 'utf8')) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  async function save(record) {
    const tmp = path + '.' + randomUUID()
    await writeFile(tmp, JSON.stringify(record), { flag: 'wx', mode: 0o600 })
    await rename(tmp, path)
  }

  async function status() {
    const record = await receipt()
    const disk = await readFile(engine).catch(() => Buffer.alloc(0))
    const info = marker(disk)
    const installed = disk.equals(original) && original.length ? running : info?.version
    const blocked = !supported ? 'Unsupported installation. Start the matching official bundled Studio.' :
      !installed || info?.target !== target || compare(installed, running) < 0 ||
        (installed === running && !disk.equals(original)) ? 'Disk identity changed or is unknown. Restore the matching release before updating.' : undefined
    return { version, running, installed, engine, root: dirname(engine), updateRoot: root, target, mode,
      channel: stable.test(version) ? 'Stable' : 'Unknown', blocked, busy: busy || starting,
      outcome: record?.status, progress, error: lastError || record?.error }
  }

  async function check() {
    offer = undefined
    const current = await status()
    if (current.blocked || current.busy) return current
    const disk = await readFile(engine)
    const release = await services.discover(target, running, current.installed)
    const restartOnly = current.installed !== running
    const expected = restartOnly ? await services.artifactHash(release) : undefined
    requireUpdate(restartOnly ? sha(disk) === expected : disk.equals(original), 'Disk identity is unverified. Restore the matching release.')
    const available = compare(release.version, running) > 0
    const { jobs, continuing = [], unavailable = [] } = available ? await inspect() : { jobs: [] }
    const fingerprint = sha(JSON.stringify([release, current.installed, sha(disk)]))
    if (!busy) offer = available && !jobs.length ? { id: randomUUID(), fingerprint, release, restartOnly, expected, unavailable } : undefined
    return { ...current, ...release, version: current.version, next: release.version,
      restartOnly, available, jobs, continuing, unavailable, approval: offer?.id, error: undefined }
  }

  async function install(selected) {
    const { release, restartOnly } = selected
    const record = { version: release.version, previousVersion: running, startedAt: Date.now(), status: 'installing',
      stateRoot, target, transaction: randomUUID() }
    let recorded = false
    try {
      // Approval pauses new requests and reconciliation. Let already admitted
      // operations finish before reading state or replacing the executable.
      progress = 'Waiting for current workspace and release operations to finish…'
      const deadline = Date.now() + 120000
      while (requests || releaseBusy()) {
        requireUpdate(Date.now() < deadline, 'Workspace operations are still active. Retry the update later.')
        await new Promise(resolve => setTimeout(resolve, 250))
      }
      progress = 'Confirming the approved release…'
      const fresh = await services.discover(target, running, restartOnly ? release.version : running)
      const disk = await readFile(engine)
      requireUpdate(selected.fingerprint === sha(JSON.stringify([fresh, restartOnly ? release.version : running, sha(disk)])),
        'Release or installation changed. Check again and approve the new target.')
      requireUpdate(!(await inspect()).jobs.length, 'Work is active. Defer and check again.')
      await mkdir(root, { recursive: true, mode: 0o700 })
      requireUpdate(await realpath(root) === join(await realpath(stateRoot), 'local-upgrades'), 'Unexpected update directory. Check local installation paths.')
      await save(record)
      recorded = true
      progress = 'Verifying the published artifact…'
      const expected = selected.expected ?? await services.artifactHash(release)
      const destination = await mkdtemp(join(root, 'bin-'))
      let next
      const previous = join(await mkdtemp(join(root, 'bin-')), binary)
      await writeFile(previous, original, { flag: 'wx', mode: 0o700 })
      if (restartOnly) {
        requireUpdate(sha(disk) === expected, 'Installed executable does not match the published release.')
        next = join(destination, binary)
        await writeFile(next, disk, { flag: 'wx', mode: 0o700 })
      } else {
        progress = 'Installing into a private staging directory…'
        next = await services.stage(release, destination)
      }
      progress = 'Checking engine identity and saved work…'
      await services.verifyEngine(next, expected, release.version, target)
      requireUpdate((await readFile(engine)).equals(disk) && (await readFile(previous)).equals(original), 'Previous executable changed. Restore it before retrying.')
      const state = await inspect(true)
      requireUpdate(JSON.stringify(state.unavailable ?? [])===JSON.stringify(selected.unavailable),
        'Workspace availability changed. Check the update again.')
      requireUpdate(!requests && !state.jobs.length, 'Work started during verification. Defer and check again.')
      await save({ ...record, status: 'restarting', unavailable:selected.unavailable, fingerprint: state.fingerprint, expected, previousHash: sha(original) })
      progress = 'Restarting Studio…'
      await services.supervise([path, previous, next, String(port), String(process.pid)])
      shutdown()
    } catch (error) {
      progress = undefined
      lastError = diagnostic(error)
      try { if (recorded) await save({ ...record, status: 'failed', error: lastError }) }
      finally { busy = false }
    }
  }

  function approve(id) {
    requireUpdate(!busy && !starting && offer && id === offer.id, 'Busy or expired approval. Check again.')
    const selected = offer
    busy = true
    offer = undefined
    lastError = undefined
    void install(selected).catch(() => { lastError = 'Could not save update diagnostics. Check disk space and permissions.' })
  }

  async function handle(request, response) {
    const send = (code, body) => {
      response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' })
      response.end(JSON.stringify(body))
    }
    try {
      if (request.method === 'GET') return send(200, await status())
      if (request.method !== 'POST') return send(405, {})
      if (token && request.headers.authorization === 'Bearer ' + token) {
        const state = await inspect(true)
        const pending = await receipt()
        requireUpdate(starting && pending?.transaction === transaction && pending.fingerprint === state.fingerprint && !state.jobs.length,
          'State changed during startup. Review the saved workspace.')
        if (request.headers['x-studio-ready'] === '1') starting = false
        return send(200, { version, running, stateRoot, fingerprint: state.fingerprint, engineHash: sha(original) })
      }
      if (request.headers.origin !== 'http://' + request.headers.host || request.headers['content-type'] !== 'application/json') return send(403, {})
      if (request.headers['x-studio-update'] === 'jobs') return send(200, { jobs: (await inspect()).jobs })
      if (request.headers['x-studio-update'] === 'check') return send(200, await check())
      if (request.headers['x-studio-update'] !== 'approve') return send(400, {})
      approve(request.headers['x-studio-approval'])
      send(202, { busy: true })
    } catch (error) { send(409, { error: diagnostic(error) }) }
  }

  return { handle, check, approve, status, get paused() { return busy || starting },
    async run(fn) {
      if (busy || starting) return
      requests++
      try { return await fn() } finally { requests-- }
    } }
}
