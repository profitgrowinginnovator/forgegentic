import { test, expect, vi, afterEach } from 'vitest'
import { mkdtemp, readFile, readdir, realpath, writeFile, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { gzipSync } from 'node:zlib'
import { studioUpdates } from './studio-updates.mjs'
import { installerPin, artifactHash, binary, installerArgs, repository, selectRelease, sha, stage, targetFor, verifyEngine } from './studio-update-release.mjs'

const target = targetFor(process.platform, process.arch)
const old = '0.3.9'
const next = '0.3.10'
const identity = (version, storage = 1) => 'forgegentic-studio-v1/' + version + '/' + target + '/storage-' + storage + '/end'
const registry = num => ({ num, yanked: false })
function github(version, platform = target) {
  const name = 'forgegentic-v' + version + '-' + platform + '.tar.gz'
  return { tag_name: 'v' + version, body: 'Release notes', assets: [{ name, digest: 'sha256:' + 'a'.repeat(64),
    browser_download_url: repository + '/releases/download/v' + version + '/' + name }] }
}
const release = selectRelease([registry(next)], [github(next)], target, old)
const roots = []
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await Promise.all(roots.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function fixture(bundled = '1', releaseBusy) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'studio-update-')))
  roots.push(root)
  const engine = join(root, binary)
  await writeFile(engine, identity(old))
  const history = JSON.stringify({ ideas: [{ approved: true, draft: 'edit', backlog: [1], files: [sha('data')] }],
    config: { enabled: true }, audit: [1], missions: [{ gate: 'waiting' }] })
  await writeFile(join(root, 'studio.json'), history)
  const inspect = vi.fn(async () => ({ jobs: [], fingerprint: sha(await readFile(join(root, 'studio.json'))) }))
  const shutdown = vi.fn()
  const services = {
    discover: vi.fn(async () => ({ ...release, latest: next })),
    artifactHash: vi.fn(async () => sha(identity(next))),
    stage: vi.fn(async (_, dir) => {
      const path = join(dir, binary)
      await writeFile(path, identity(next))
      return path
    }),
    verifyEngine: vi.fn(async (path, hash) => expect(sha(await readFile(path))).toBe(hash)),
    supervise: vi.fn(),
  }
  const updates = await studioUpdates({ engine, stateRoot: root, version: old, port: 9229, releaseBusy, inspect, shutdown, services,
    env: { FORGEGENTIC_ENGINE_VERSION: old, FORGEGENTIC_ENGINE_BUNDLED: bundled, FORGEGENTIC_ENGINE_TARGET: target } })
  return { root, engine, updates, services, inspect, shutdown, history }
}

test('FG3-A/I unsupported source and differing disk identities', async () => {
  const source = await fixture('0')
  expect((await source.updates.check()).blocked).toMatch(/Unsupported/)
  expect(source.services.discover).not.toHaveBeenCalled()
  const { updates, engine } = await fixture()
  expect(await updates.status()).toMatchObject({ running: old, installed: old })
  await writeFile(engine, identity('0.2.1'))
  expect((await updates.check()).blocked).toMatch(/Disk/)
  await writeFile(engine, 'unknown')
  expect((await updates.status()).installed).toBeUndefined()
})

test('FG3-B stable numeric order, incompatible, yanked and prerelease filtering on six release targets', () => {
  for (const os of ['darwin','linux','win32']) for (const arch of ['arm64','x64']) {
    const platform = targetFor(os, arch)
    const versions = [registry(old), registry('1.0.0-beta'), registry('1.0.1'), { num: '2.0.0', yanked: true }]
    const releases = [github(old, platform), github('1.0.1','wrong'), github('2.0.0',platform)]
    expect(selectRelease(versions, releases, platform, old).version).toBe(old)
    expect(selectRelease([...versions, registry(next)], [...releases, github(next,platform)], platform, old).version).toBe(next)
  }
})

test('FG3-C/E cancellation and mission deferral never start a transaction', async () => {
  const { root, updates, services, inspect } = await fixture()
  const before = await readdir(root)
  services.discover.mockResolvedValueOnce({ ...release, version: old, latest: old })
  expect(await updates.check()).toMatchObject({ available: false, approval: undefined })
  const result = await updates.check()
  expect(result).toMatchObject({ next, running: old, source: repository + '/releases/tag/v' + next })
  inspect.mockResolvedValueOnce({ jobs: ['Mission · export'] })
  expect(await updates.check()).toMatchObject({ jobs: ['Mission · export'], approval: undefined })
  expect(() => updates.approve(result.approval)).toThrow()
  expect((await updates.check()).approval).toBeTruthy()
  expect(await readdir(root)).toEqual(before)
  expect(services.stage).not.toHaveBeenCalled()
  expect(services.supervise).not.toHaveBeenCalled()
})

test.each([false,true])('FG3-D/H/I exact approval, retained release and single handoff, restart only %s', async restart => {
  const { root, updates, engine, history, services, shutdown } = await fixture()
  if (restart) await writeFile(engine, identity(next))
  const offer = await updates.check()
  expect(offer.restartOnly).toBe(restart)
  expect(() => updates.approve('other')).toThrow()
  updates.approve(offer.approval)
  expect(() => updates.approve(offer.approval)).toThrow()
  await vi.waitFor(() => expect(shutdown).toHaveBeenCalledOnce())
  expect(services.stage).toHaveBeenCalledTimes(restart ? 0 : 1)
  expect(services.supervise).toHaveBeenCalledOnce()
  const [path, backup, staged, port] = services.supervise.mock.calls[0][0]
  expect(port).toBe('9229')
  expect(await readFile(backup, 'utf8')).toBe(identity(old))
  expect(await readFile(staged, 'utf8')).toBe(identity(next))
  expect(JSON.parse(await readFile(path))).toMatchObject({ version: next, fingerprint: sha(history), stateRoot: root })
  expect(await readFile(join(root, 'studio.json'), 'utf8')).toBe(history)
})

test.each(['offline','missing','permission','changed','invalid'])('FG3-F security preserves working release on %s', async reason => {
  const { updates, services, engine, shutdown } = await fixture()
  const { approval } = await updates.check()
  const error = Object.assign(Error('secret-value'), { code: reason === 'missing' ? 'ENOENT' : 'EACCES' })
  if (reason === 'offline') services.discover.mockRejectedValueOnce(Error('secret-value'))
  else if (reason === 'changed') services.discover.mockResolvedValueOnce({ ...release, version: '1.0.0' })
  else if (reason === 'invalid') {
    services.verifyEngine = verifyEngine
    services.artifactHash.mockResolvedValueOnce('bad')
  }
  else services.stage.mockRejectedValueOnce(error)
  updates.approve(approval)
  await vi.waitFor(async () => expect((await updates.status()).busy).toBe(false))
  expect((await updates.status()).error).toMatch(({ offline:/connectivity/, changed:/changed/, missing:/Cargo/, invalid:/differs/, permission:/permissions/ })[reason])
  expect(JSON.stringify(await updates.status())).not.toContain('secret-value')
  expect(await readFile(engine, 'utf8')).toBe(identity(old))
  expect(shutdown).not.toHaveBeenCalled()
})

test('FG3-G security blocks irreversible storage before execution and rejects ambiguous evidence', async () => {
  const { engine } = await fixture()
  await writeFile(engine, identity(next, 2))
  await expect(verifyEngine(engine, sha(identity(next, 2)), next, target)).rejects.toThrow(/migration/)
  expect(() => selectRelease([], [github(next)], target, old)).toThrow(/disagree/)
  const bad = github(next)
  bad.assets[0].digest = null
  expect(() => selectRelease([registry(next)], [bad], target, old)).toThrow(/SHA-256/)
  const tar = Buffer.alloc(2048)
  tar.write(binary)
  tar.write('00000000003',124)
  tar.write('abc',512)
  const archive = gzipSync(tar)
  vi.stubGlobal('fetch', async () => new Response(archive))
  await expect(artifactHash(release)).rejects.toThrow(/checksum/)
  expect(await artifactHash({ ...release, digest: sha(archive) })).toBe(sha('abc'))
})

test('FG3 security refuses foreign origins and limits installer arguments', async () => {
  const { updates } = await fixture()
  const response = { writeHead: vi.fn(), end: vi.fn() }
  await updates.handle({ method: 'POST', headers: { host: 'localhost:9229', origin: 'https://example.com', 'x-studio-update': 'approve' } }, response)
  expect(response.writeHead.mock.calls[0][0]).toBe(403)
  expect(installerArgs(release, '/tmp/a b')).toEqual(['--no-confirm','--no-symlinks','--no-track','--disable-telemetry',
    '--strategies','crate-meta-data','--targets',target,'--version','=0.3.10','--install-path','/tmp/a b',
    '--pkg-url',release.url,'--pkg-fmt','tgz','--bin-dir','{ bin }{ binary-ext }','forgegentic'])
})

test.runIf(process.platform !== 'win32')('FG3 security invokes only a pinned cargo-binstall fixture', async () => {
  const { root } = await fixture()
  vi.stubEnv('CARGO_HOME', root)
  await mkdir(join(root,'bin'), { mode: 0o700 })
  const executable = '#!' + process.execPath + '\n' + `
    if (process.argv[2] === '-V') console.log('1.25.3')
    else require('node:fs').writeFileSync('trace.json', JSON.stringify(process.argv.slice(2)))
  `
  await writeFile(join(root,'bin','cargo-binstall'), executable, { mode: 0o700 })
  await writeFile(join(root,'.crates2.json'), JSON.stringify({ installs: {
    'cargo-binstall 1.25.3 (registry+https://github.com/rust-lang/crates.io-index)': { bins: ['cargo-binstall'] }
  }}), { mode: 0o600 })
  vi.stubEnv('FORGEGENTIC_BINSTALL_SHA256', 'wrong')
  await expect(stage(release, root)).rejects.toThrow(/digest/)
  vi.stubEnv('FORGEGENTIC_BINSTALL_SHA256', sha(executable))
  await stage(release, root)
  expect(JSON.parse(await readFile(join(root,'trace.json')))).toEqual(installerArgs(release, root))
})

test.each([true,false])('FG3-D/G supervisor checks the original state and makes at most one rollback, healthy %s', async healthy => {
  const { restart } = await import('./studio-local-upgrade.mjs')
  const { root, updates, services, shutdown, history } = await fixture()
  updates.approve((await updates.check()).approval)
  await vi.waitFor(() => expect(shutdown).toHaveBeenCalledOnce())
  const [path, previous, staged, port] = services.supervise.mock.calls[0][0]
  const { transaction } = JSON.parse(await readFile(path))
  const launches = []
  let version, token, hash
  const start = (file, args, options) => {
    expect(args).toEqual(['studio','--port',port])
    expect(options.env.FORGEGENTIC_UPDATE_TRANSACTION).toBe(transaction)
    token = options.env.FORGEGENTIC_LOCAL_RESTART_TOKEN
    launches.push(file)
    version = file === previous ? old : next
    hash = sha(identity(version))
    return { pid: 123, exitCode: !healthy && version === next ? 1 : null, on() {}, unref() {} }
  }
  vi.stubGlobal('fetch', async (url, init) => {
    expect(url.startsWith('http://127.0.0.1:' + port + '/')).toBe(true)
    if (url.endsWith('/studio-update')) {
      expect(init.headers.Authorization).toBe('Bearer ' + token)
      return Response.json({ version, running:version, stateRoot:root, fingerprint:sha(history), engineHash:hash })
    }
    return new Response('<script src="/assets/test.js"></script>', { headers:{ 'X-Forgegentic-Version':version } })
  })
  const stopped = vi.spyOn(process, 'kill').mockImplementation(() => { throw Object.assign(Error(),{ code:'ESRCH' }) })
  try { await restart(path,previous,staged,port,'1234',start) } finally { stopped.mockRestore() }
  expect(launches).toEqual(healthy ? [staged] : [staged,previous])
  expect(JSON.parse(await readFile(path)).status).toBe(healthy ? 'implemented' : 'rolled-back')
  expect(JSON.parse(await readFile(join(root,'local-upgrades','current.json')))).toBe(healthy ? staged : previous)
  expect(await readFile(join(root,'studio.json'),'utf8')).toBe(history)
})

test('a pinned background job can continue through an approved update', async () => {
  const { updates, inspect, shutdown, history } = await fixture()
  const continuing = ['Mission · export', 'Discovery · import']
  inspect.mockResolvedValue({jobs:[], continuing, fingerprint:sha(history)})
  const offer = await updates.check()
  expect(offer.continuing).toEqual(continuing)
  updates.approve(offer.approval)
  await vi.waitFor(() => expect(shutdown).toHaveBeenCalledOnce())
})

test('update approval lets in-flight requests and release polling finish before staging', async () => {
  let polling = true
  const { updates, services, shutdown } = await fixture('1', () => polling)
  const { approval } = await updates.check()
  let finish
  const pending = updates.run(() => new Promise(resolve => { finish = resolve }))
  updates.approve(approval)
  expect(updates.paused).toBe(true)
  expect(services.stage).not.toHaveBeenCalled()
  finish()
  await pending
  await new Promise(resolve => setTimeout(resolve, 300))
  expect(services.stage).not.toHaveBeenCalled()
  polling = false
  await vi.waitFor(() => expect(shutdown).toHaveBeenCalledOnce(), {timeout:3000})
})

test('official Binstall pins are specific to version and target and respect explicit operator overrides', () => {
  const target = 'aarch64-apple-darwin'
  expect(installerPin('1.25.3',target)).toBe('c46ab673db4d42adec26e09b3bff5b6be1467aa876a3c2f01aeaebb7b2a411dd')
  expect(installerPin('1.25.3',target,'wrong')).toBe('wrong')
  expect(installerPin('1.25.4',target)).toBeUndefined()
  expect(installerPin('1.25.3','unknown')).toBeUndefined()
  expect(installerPin('1.25.3','x86_64-apple-darwin')).not.toBe(installerPin('1.25.3',target))
})

test('a stable unavailable workspace can restart but a visibility change requires a fresh check', async()=>{
  for(const changed of [false,true]){
    const {updates,inspect,shutdown,services}=await fixture()
    const unavailable=['https://github.com/example/offline']
    inspect.mockImplementation(async verify=>({jobs:[],fingerprint:'checked',unavailable:changed && verify?[]:unavailable}))
    const offer=await updates.check()
    expect(offer.unavailable).toEqual(unavailable)
    updates.approve(offer.approval)
    if(changed){
      await vi.waitFor(async()=>expect((await updates.status()).error).toMatch(/availability changed/))
      expect(shutdown).not.toHaveBeenCalled()
    }else{
      await vi.waitFor(()=>expect(shutdown).toHaveBeenCalledOnce())
      const [receipt]=services.supervise.mock.calls[0][0]
      expect(JSON.parse(await readFile(receipt)).unavailable).toEqual(unavailable)
    }
  }
})
