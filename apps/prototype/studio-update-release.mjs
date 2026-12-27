import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'

const exec = promisify(execFile)
export const repository = 'https://github.com/profitgrowinginnovator/forgegentic'
const api = 'https://api.github.com/repos/profitgrowinginnovator/forgegentic/releases'
export const stable = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/
export const binary = process.platform === 'win32' ? 'forgegentic.exe' : 'forgegentic'
export const sha = bytes => createHash('sha256').update(bytes).digest('hex')
export class UpdateError extends Error {}
export function requireUpdate(ok, message) {
  if (!ok) throw new UpdateError(message)
}

export function targetFor(os, arch) {
  const cpu = { arm64: 'aarch64', x64: 'x86_64' }[arch]
  const system = { darwin: 'apple-darwin', win32: 'pc-windows-msvc', linux: 'unknown-linux-gnu' }[os]
  return cpu && system && cpu + '-' + system
}

export function compare(a, b) {
  const parts = b.split('.')
  for (const [i, n] of a.split('.').entries()) if (+n !== +parts[i]) return +n - +parts[i]
  return 0
}

const disagreement = 'crates.io and GitHub release records disagree. Wait for publication to finish and check again.'
export function selectRelease(versions, releases, target, floor) {
  const registry = new Map()
  for (const row of versions) {
    if (!stable.test(row.num)) continue
    requireUpdate(typeof row.yanked === 'boolean' && !registry.has(row.num), disagreement)
    registry.set(row.num, row.yanked)
  }
  const published = new Map()
  for (const release of releases) {
    const v = release.tag_name?.slice(1)
    if (release.draft || release.prerelease || !stable.test(v) || release.tag_name !== 'v' + v || compare(v, floor) < 0) continue
    requireUpdate(registry.has(v) && !published.has(v), disagreement)
    published.set(v, release)
  }
  for (const v of [...registry.keys()].sort((a,b) => compare(b,a))) {
    if (registry.get(v) || compare(v, floor) < 0) continue
    const release = published.get(v)
    requireUpdate(release, disagreement)
    const name = 'forgegentic-v' + v + '-' + target + '.tar.gz'
    const matches = release.assets.filter(asset => asset.name === name)
    if (!matches.length) continue
    const asset = matches[0]
    const url = repository + '/releases/download/v' + v + '/' + name
    requireUpdate(matches.length === 1 && asset.browser_download_url === url &&
      /^sha256:[a-f0-9]{64}$/.test(asset.digest), 'Missing or ambiguous official SHA-256 evidence. Wait for a verified artifact.')
    return { version: v, target, url, digest: asset.digest.slice(7), source: repository + '/releases/tag/v' + v,
      notes: typeof release.body === 'string' ? release.body.slice(0, 4000) : '' }
  }
  throw new UpdateError('No compatible stable artifact. Check the official releases for this platform.')
}

async function metadata(url) {
  const response = await fetch(url, { redirect: 'error', headers: { 'User-Agent': 'Forgegentic-Studio (' + repository + ')' }, signal: AbortSignal.timeout(10000) })
  requireUpdate(response.ok, 'Registry or GitHub unavailable. Check connectivity and rate limits, then retry.')
  return response.json()
}

export async function discover(target, floor, disk) {
  const { versions } = await metadata('https://crates.io/api/v1/crates/forgegentic')
  const releases = []
  for (let page = 1; page <= 10; page++) {
    const rows = await metadata(api + '?per_page=100&page=' + page)
    releases.push(...rows)
    if (rows.length < 100 || releases.some(r => r.tag_name === 'v' + floor)) break
  }
  const latest = selectRelease(versions, releases, target, floor)
  const approved = disk === floor ? latest : selectRelease(versions.filter(r => r.num === disk),
    releases.filter(r => r.tag_name === 'v' + disk), target, disk)
  return { ...approved, latest: latest.version }
}

export function marker(bytes) {
  const prefix = 'forgegentic-studio-v1/'
  const start = bytes.indexOf(prefix)
  if (start < 0) return
  const match = bytes.toString('latin1', start, start + 140).match(/^forgegentic-studio-v1\/([\d.]+)\/([a-z0-9_-]+)\/storage-(\d+)\/end/)
  if (match && stable.test(match[1])) return { version: match[1], target: match[2], storage: match[3], identity: match[0] }
}

// The release workflow archives a single regular executable. Never extract paths.
export async function artifactHash(release) {
  const response = await fetch(release.url, { signal: AbortSignal.timeout(90000) })
  requireUpdate(response.ok, 'GitHub artifact unavailable. Retry when online.')
  const chunks = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.length
    requireUpdate(length <= 128 * 1024 * 1024, 'Unexpected artifact size. Verify the published release.')
    chunks.push(chunk)
  }
  const archive = Buffer.concat(chunks)
  requireUpdate(sha(archive) === release.digest, 'Artifact checksum mismatch. Nothing was installed.')
  const tar = await promisify(gunzip)(archive, { maxOutputLength: 256 * 1024 * 1024 })
  const size = parseInt(tar.toString('ascii', 124, 136), 8)
  requireUpdate(tar.toString('utf8', 0, tar.indexOf(0)) === binary && [0,48].includes(tar[156]) &&
    size > 0 && size + 512 <= tar.length, 'Unexpected archive layout. Check the platform release.')
  return sha(tar.subarray(512, 512 + size))
}

// SHA-256 of the executable inside the official cargo-binstall 1.25.3
// target archives, verified against their GitHub release asset digests.
const trusted1253 = new Map(Object.entries({
  'aarch64-apple-darwin': 'c46ab673db4d42adec26e09b3bff5b6be1467aa876a3c2f01aeaebb7b2a411dd',
  'aarch64-pc-windows-msvc': 'd80769c36168d1901c454b4874f832b0be005a03181c94b7c72894a821f72db1',
  'aarch64-unknown-linux-gnu': 'fbb6d68112c6653638665ae139a56f94c341c2651fa7d91502b50253a1251bbf',
  'x86_64-apple-darwin': '3562bc02840841a914ae49b7ba2f90c7af57d855b7a672657996bf2ccd6aa0e3',
  'x86_64-pc-windows-msvc': 'd19fce07cfc98858f17eb65d9ea5f319b2af165a7674a682d3573c497e656f43',
  'x86_64-unknown-linux-gnu': '76138f10f60ce56e75b2d3f7e1e537f81fdf776f45ddcb49e170ded0dc73e6c0',
}))
export function installerPin(version,target,override) {
  return override ?? (version === '1.25.3' ? trusted1253.get(target) : undefined)
}

async function installer() {
  const home = await realpath(resolve(process.env.CARGO_HOME || join(homedir(), '.cargo')))
  const path = join(home, 'bin', process.platform === 'win32' ? 'cargo-binstall.exe' : 'cargo-binstall')
  const message = 'Verify cargo-binstall in your Cargo home and check its ownership and permissions.'
  for (const file of [home, join(home, 'bin'), path, join(home, '.crates2.json')]) {
    const info = await lstat(file)
    requireUpdate(!info.isSymbolicLink() && (!process.getuid || (info.uid === process.getuid() && !(info.mode & 0o022))), message)
  }
  const records = JSON.parse(await readFile(join(home, '.crates2.json'), 'utf8')).installs
  const entry = Object.keys(records).find(key => /^cargo-binstall [\d.]+ \(registry\+https:\/\/github.com\/rust-lang\/crates.io-index\)$/.test(key))
  requireUpdate(entry && records[entry].bins.includes(process.platform === 'win32' ? 'cargo-binstall.exe' : 'cargo-binstall'), message)
  const pin = installerPin(entry.split(' ')[1],targetFor(process.platform,process.arch),process.env.FORGEGENTIC_BINSTALL_SHA256)
  requireUpdate(pin === sha(await readFile(path)), 'Unrecognized cargo-binstall digest. Install the official 1.25.3 platform binary or set FORGEGENTIC_BINSTALL_SHA256 to an independently verified digest and restart Studio.')
  const { stdout } = await exec(path, ['-V'], { timeout: 5000, cwd: home })
  requireUpdate(stdout.trim() === entry.split(' ')[1], message)
  return { path, pin }
}

export function installerArgs(release, destination) {
  return ['--no-confirm', '--no-symlinks', '--no-track', '--disable-telemetry', '--strategies', 'crate-meta-data',
    '--targets', release.target, '--version', '=' + release.version, '--install-path', destination,
    '--pkg-url', release.url, '--pkg-fmt', 'tgz', '--bin-dir', '{ bin }{ binary-ext }', 'forgegentic']
}

export async function stage(release, destination) {
  const { path, pin } = await installer()
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(HOME|USERPROFILE|SYSTEMROOT|TEMP|TMP|TMPDIR|LOCALAPPDATA|APPDATA|PATH)$/i.test(key)))
  requireUpdate(sha(await readFile(path)) === pin, 'Installer changed. Reverify cargo-binstall.')
  await exec(path, installerArgs(release, destination), { cwd: destination, timeout: 300000, env, windowsHide: true })
  return join(destination, binary)
}

export async function verifyEngine(path, expected, version, target) {
  const bytes = await readFile(path)
  requireUpdate(sha(bytes) === expected && (await lstat(path)).isFile(), 'Installed binary differs from the official artifact. Previous release retained.')
  const info = marker(bytes)
  requireUpdate(info?.version === version && info.target === target && info.storage === '1',
    'Blocked incompatible or unknown data migration, version or platform. Keep the previous release.')
  const { stdout } = await exec(path, ['--studio-update-info'], { timeout: 10000 })
  requireUpdate(stdout.trim() === info.identity, 'Engine identity check failed. Keep the previous release.')
}
