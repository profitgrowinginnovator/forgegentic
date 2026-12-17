import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const archive = resolve(process.argv[2])
const manifest = resolve('engine/Cargo.toml')
const size = (await stat(archive)).size
const home = await mkdtemp(join(tmpdir(), 'forgegentic-binstall-'))
const install = join(home, 'install')
const windows = process.platform === 'win32'
const server = createServer((request, response) => {
  if (request.url !== `/${basename(archive)}`) return response.writeHead(404).end()
  response.writeHead(200, { 'Content-Length': size, 'Content-Type': 'application/gzip' })
  if (request.method === 'HEAD') response.end()
  else createReadStream(archive).pipe(response)
})
const completed = async child => {
  const [code] = await once(child, 'exit')
  assert.equal(code, 0)
}
let studio
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  await completed(spawn('cargo', [
    'binstall', '--manifest-path', manifest, '--root', install, '--no-confirm',
    '--disable-telemetry', '--allow-insecure-http',
    '--pkg-url', `http://127.0.0.1:${port}/forgegentic-v{ version }-{ target }.tar.gz`, 'forgegentic',
  ], { stdio: 'inherit' }))
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  const env = { ...process.env, FORGEGENTIC_HOME: join(home, 'state') }
  delete env.FORGEGENTIC_STUDIO_RUNTIME
  studio = spawn(join(install, 'bin', windows ? 'forgegentic.exe' : 'forgegentic'), [
    'dev', '--port', String(port),
  ], {
    cwd: home,
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  const address = `http://127.0.0.1:${port}`
  let page
  for (let attempt = 0; attempt < 100 && studio.exitCode === null; attempt++) {
    page = await fetch(address, { signal: AbortSignal.timeout(1000) }).catch(() => undefined)
    if (page?.ok) break
    await delay(100)
  }
  assert.ok(page?.ok, 'Studio did not serve its home page')
  const html = await page.text()
  const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
  assert.ok(asset, 'Studio HTML did not reference a built JavaScript asset')
  assert.ok((await fetch(address + asset)).ok, 'Studio did not serve its frontend asset')
} finally {
  server.close()
  if (studio?.pid && studio.exitCode === null) {
    const exited = once(studio, 'exit')
    if (windows) {
      await completed(spawn('taskkill', ['/PID', String(studio.pid), '/T', '/F']))
    } else {
      studio.kill()
    }
    await exited
  }
  await rm(home, { recursive: true, force: true, maxRetries: 5 })
}
