// Run from the project root after the frontend build. All state and binaries
// belong to this fixture. Network requests outside loopback are intercepted.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, realpath, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { binary, installerArgs, marker, repository, sha, targetFor } from './studio-update-release.mjs'
import { saveFiles, approveFiles, verifyStudioFiles } from './studio-files.mjs'

const start = performance.now()
const root = await realpath(await mkdtemp(join(tmpdir(), 'fg-update-')))
const target = targetFor(process.platform, process.arch)
const cargo = join(root, 'cargo')
const installer = join(cargo, 'bin', process.platform === 'win32' ? 'cargo-binstall.exe' : 'cargo-binstall')
const build = resolve(process.env.CARGO_TARGET_DIR || join(root, 'target'))
const runtime = join(root, 'runtime')
// Optional cross-version rehearsal uses a copy of the published 1.0.1 binary.
const previous = process.env.FORGEGENTIC_TEST_PREVIOUS_BINARY
const before = previous ? '1.0.1' : '0.8.9'
const after = previous ? '1.0.2' : '0.8.10'
const name = 'forgegentic-v' + after + '-' + target + '.tar.gz'
const url = repository + '/releases/download/v' + after + '/' + name
const preload = join(root, 'fixture.mjs')
const trace = join(root, 'trace')
async function bundle(version) {
  const packageDir = join(root, version)
  await mkdir(packageDir)
  await cp('engine/src', join(packageDir, 'src'), { recursive: true })
  await cp('engine/build.rs', join(packageDir, 'build.rs'))
  for (const file of ['Cargo.toml','Cargo.lock']) {
    const source = await readFile('engine/' + file,'utf8')
    await writeFile(join(packageDir,file), source.replace(/name = "forgegentic"\nversion = "[^"]+"/, 'name = "forgegentic"\nversion = "' + version + '"'))
  }
  const archive = join(packageDir, 'runtime.tar.gz')
  await writeFile(join(runtime, 'version.txt'), version)
  execFileSync('tar', ['-czf', archive, '-C', runtime, '.'])
  execFileSync('cargo', ['build','--offline','--locked','--manifest-path',join(packageDir,'Cargo.toml'),'--target-dir',build],
    { env: { ...process.env, FORGEGENTIC_BUNDLE_RUNTIME: archive }, stdio: 'inherit' })
  const path = join(packageDir, binary)
  await cp(join(build,'debug',binary), path)
  assert.equal(marker(await readFile(path)).version, version)
  assert.equal(execFileSync(path, ['--studio-update-info'], { encoding: 'utf8' }).trim(),
    'forgegentic-studio-v1/' + version + '/' + target + '/storage-1/end')
  return path
}

async function exercise(engine, fail) {
  await rm(trace,{ force:true })
  const home = join(root, fail ? 'failure' : 'healthy')
  const state = join(home,'installed','studio')
  await mkdir(state,{ recursive: true })
  const product = { id:'local', repository:'/fixture' }
  const idea = { id:'fixture', productId:'local', title:'Saved', prototype:{ revision:3, decision:{ status:'approved' } }, draft:'edited' }
  await saveFiles(state, idea, product, [{ name:'spec.md', data:Buffer.from('keep me').toString('base64') }])
  approveFiles(idea, idea.pendingFiles[0].submission)
  const discovery = join(state, 'discovery', 'monitored')
  await mkdir(discovery, { recursive:true })
  idea.discovery = { status:'running', runId:'monitored' }
  const history = JSON.stringify({ products:[product], ideas:[idea], backlog:['fixture'], missions:[{ gate:'waiting' }], audit:['created'], config:{ lang:'en' } })
  await writeFile(join(state,'studio.json'),history)
  const reservation = createServer().listen(0,'127.0.0.1')
  await once(reservation,'listening')
  const port = reservation.address().port
  await new Promise(resolve => reservation.close(resolve))
  const origin = 'http://127.0.0.1:' + port
  const endpoint = origin + '/api/v1/studio-update'
  const env = { ...process.env, FORGEGENTIC_HOME: home, CARGO_HOME: cargo, FORGEGENTIC_BINSTALL_SHA256:sha(await readFile(installer)),
    NODE_OPTIONS:'--import=' + pathToFileURL(preload).href, FAIL_FIXTURE: String(fail) }
  delete env.FORGEGENTIC_STUDIO_RUNTIME
  delete env.FORGEGENTIC_LOCAL_RESTART_TOKEN
  const child = spawn(engine,['studio','--port',String(port)], { env, stdio:'inherit' })
  async function waitFor(predicate) {
    for (let attempt = 0; attempt < 240; attempt++) {
      const data = await fetch(endpoint,{ signal:AbortSignal.timeout(1000) }).then(r=>r.json()).catch(()=>null)
      if (data?.error && data.outcome !== 'rolled-back') throw Error(data.error)
      if (data && predicate(data)) return data
      await delay(250)
    }
    throw Error('Studio failed to reconnect')
  }
  try {
    const initial = await waitFor(data => data.running === before)
    assert.equal(initial.installed, before)
    const post = (action, approval = '') => fetch(endpoint,{ method:'POST', headers:{ origin, 'content-type':'application/json',
      'x-studio-update':action, 'x-studio-approval':approval } })
    const legacy = await (await post('check')).json()
    assert.deepEqual(legacy.jobs, ['Discovery · Saved'])
    assert.equal(legacy.approval, undefined)
    await writeFile(join(discovery, 'independent-job'), '1')
    const offer = await (await post('check')).json()
    assert.deepEqual(offer.continuing, ['Discovery · Saved'])
    assert.equal(offer.next, after)
    assert.equal(offer.source, repository + '/releases/tag/v' + after)
    assert.equal((await post('approve',offer.approval)).status,202)
    const final = await waitFor(data => !data.busy && data.outcome === (fail ? 'rolled-back' : 'implemented'))
    assert.equal(final.running,fail ? before : after)
    assert.equal(final.version, final.running)
    const current = JSON.parse(await readFile(join(state,'local-upgrades','current.json')))
    assert.equal(await realpath(current),await realpath(final.engine))
    assert.equal(await readFile(join(state,'studio.json'),'utf8'),history)
    await verifyStudioFiles(state,idea,product)
    const args = JSON.parse(await readFile(trace))
    const destination = args[args.indexOf('--install-path') + 1]
    assert.equal(resolve(destination,'..'),join(state,'local-upgrades'))
    assert.deepEqual(args,installerArgs({target,version:after,url},destination))
    const duplicate = spawn(engine,['studio','--port',String(port)],{ env, stdio:'ignore', timeout:5000 })
    assert.equal((await once(duplicate,'exit'))[0],1)
    assert.equal((await (await fetch(endpoint)).json()).running,final.running)
    console.log('FG3 native fixture',target,before,after,final.outcome,'one listener, history and attachments verified',args)
  } finally {
    if (child.exitCode === null && !child.signalCode) child.kill()
    const pids = await readFile(join(home,'listeners'),'utf8').catch(()=>'')
    for (const pid of pids.trim().split('\n').filter(Boolean)) {
      try { process.kill(Number(pid)) } catch (error) { if (error.code !== 'ESRCH') throw error }
    }
    await delay(400)
  }
}

try {
  await mkdir(runtime)
  await cp("engine/sdlc/runtime-lock.json", join(runtime, "runtime-lock.json"))
  for (const file of await readdir('apps/prototype')) {
    if (file === 'dist' || (file.endsWith('.mjs') && !file.endsWith('.test.mjs') && file !== 'update-smoke.mjs'))
      await cp(join('apps/prototype',file),join(runtime,file),{ recursive:true })
  }
  const engine = previous ? join(root, before, binary) : await bundle(before)
  if (previous) {
    await mkdir(join(root,before))
    await cp(previous,engine)
    assert.equal(execFileSync(engine,['--studio-update-info'],{encoding:'utf8'}).trim(),
      'forgegentic-studio-v1/' + before + '/' + target + '/storage-1/end')
  }
  const candidate = await bundle(after)
  const archive = join(root,name)
  execFileSync('tar',['-czf',archive,'-C',join(root,after),binary])
  const asset = { name, browser_download_url:url, digest:'sha256:' + sha(await readFile(archive)) }
  await writeFile(preload,`
    import fs from 'node:fs'
    import path from 'node:path'
    if (process.argv[1]?.endsWith('installed-studio.mjs')) {
      fs.appendFileSync(path.join(process.env.FORGEGENTIC_HOME,'listeners'), process.pid + '\\n')
      if (process.env.FAIL_FIXTURE === 'true' && process.env.FORGEGENTIC_ENGINE_VERSION === '${after}') process.exit(1)
    }
    const local = globalThis.fetch
    globalThis.fetch = async (url,options) => {
      if (url.startsWith('http://127.0.0.1:')) return local(url,options)
      if (url === 'https://crates.io/api/v1/crates/forgegentic') return Response.json({ versions:[{ num:'${after}', yanked:false }] })
      if (url === 'https://api.github.com/repos/profitgrowinginnovator/forgegentic/releases?per_page=100&page=1')
        return Response.json([{tag_name:'v${after}',assets:[${JSON.stringify(asset)}]}])
      if (url === '${url}') return new Response(fs.readFileSync(${JSON.stringify(archive)}))
      throw Error('Unexpected external request')
    }
  `)
  await mkdir(join(cargo,'bin'),{recursive:true,mode:0o700})
  await writeFile(join(cargo,'.crates2.json'),JSON.stringify({installs:{
    'cargo-binstall 1.25.3 (registry+https://github.com/rust-lang/crates.io-index)':{bins:[process.platform === 'win32' ? 'cargo-binstall.exe' : 'cargo-binstall']}
  }}),{mode:0o600})
  const source = join(root,'installer.rs')
  await writeFile(source,`
    fn main() {
      let args: Vec<_> = std::env::args().skip(1).collect();
      if args[0] == "-V" { println!("1.25.3"); return }
      let dest = &args[args.iter().position(|a| a == "--install-path").unwrap()+1];
      std::fs::copy(env!("FIXTURE_BINARY"),std::path::Path::new(dest).join("${binary}")).unwrap();
      std::fs::write(env!("FIXTURE_TRACE"),format!("{:?}",args)).unwrap();
    }`)
  execFileSync('rustc',[source,'-o',installer],{ env:{...process.env,FIXTURE_BINARY:candidate,FIXTURE_TRACE:trace} })
  await exercise(engine,false)
  await exercise(engine,true)
  console.log('FG3 elapsed ms',performance.now()-start)
} finally { await rm(root,{recursive:true,force:true,maxRetries:5}) }
