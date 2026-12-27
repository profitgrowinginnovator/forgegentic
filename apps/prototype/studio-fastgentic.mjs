import { readFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
async function verifierPlatform() {
  return process.env.DOCKER_DEFAULT_PLATFORM ||
    (await exec('docker', ['version','--format','{{.Server.Os}}/{{.Server.Arch}}'], {timeout:10000})).stdout.trim()
}

export async function runtimeHint(context, platform = verifierPlatform) {
  if (!/\bfastgentic\b/i.test(context)) return ''
  const target = await platform()
  const arch = new Map([['linux/arm64','aarch64'],['linux/arm64/v8','aarch64'],['linux/amd64','x86_64']]).get(target)
  const url = new URL('./runtime-lock.json', import.meta.url)
  const data = await readFile(url, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
    return readFile(new URL('../../engine/sdlc/runtime-lock.json', import.meta.url), 'utf8')
  })
  const lock = JSON.parse(data)
  const triple = arch + '-unknown-linux-gnu'
  const pins = lock.linux?.[triple]
  if (!arch || !pins) throw new Error('No qualified Fastgentic verifier runtime for ' + target)
  const asset = 'fastgentic-' + triple
  for (const name of [asset,asset+'.sig','fastgentic-host','fastgentic-compiler','local.wasm','sqlite.wasm']) {
    if (!/^[0-9a-f]{64}$/.test(pins[name])) throw new Error('Missing Fastgentic verifier pin for ' + name)
  }
  return [
    'For Fastgentic dependencies only, respect the approved version and scope. Studio verifier platform ' + target + '.',
    'Fastgentic ' + lock.version + ' source ' + lock.commit + ', Linux distribution verified by Forgegentic with Minisign and offline doctor on Debian trixie (requires glibc >= 2.39, bookworm fails).',
    'Use TARGETARCH in the dependency Dockerfile. Download the matching executable and .sig from https://github.com/profitgrowinginnovator/fastgentic/releases/download/v' + lock.version + '/ before offline checks. Verify both SHA-256 pins before execution, then verify doctor --json tool hashes offline with writable HOME.',
    'Use the Linux pins below instead of the macOS host pins for Linux. Check the upstream release for availability before reporting missing assets. Never substitute unpinned downloads. ARM64 lacks rig-adapter. These checks cover runtime distribution only, not application acceptance.',
    JSON.stringify(lock.linux)
  ].join('\n')
}
