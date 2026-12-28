import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'

const digest = value => createHash('sha256').update(value).digest('hex')

// Infer a dependency only from a repository-relative reference to a version
// file and a matching pre-change checksum. Never refresh unrelated hashes.
export async function refreshManifests(git, resolve, changes, plan) {
  const manifests = new Map()
  const paths = await git('ls-files', '-z', '--', '*.json')
  for (const path of paths.split('\0').filter(Boolean)) {
    if (changes.has(path) || !/^[\w./-]+$/.test(path) || path.startsWith('.github/')) continue
    const file = await resolve(path)
    if (!file) continue
    const before = await readFile(file, 'utf8')
    let data
    try { data = JSON.parse(before) } catch { continue }
    if (!data?.sha256 || typeof data.sha256 !== 'object' || Array.isArray(data.sha256)) continue
    manifests.set(path, { file, before, data })
  }

  // Discover the closure first so a manifest referencing both a lock file
  // and another manifest is written once, after both inputs are final.
  const affected = new Set(changes.keys())
  for (const input of affected) {
    for (const [path, { data }] of manifests) {
      if (Object.hasOwn(data.sha256, input)) affected.add(path)
    }
  }
  const pending = [...affected].filter(path => manifests.has(path))
  while (pending.length) {
    const index = pending.findIndex(path =>
      !Object.keys(manifests.get(path).data.sha256).some(key => pending.includes(key)))
    if (index < 0) throw Error('Circular release checksum dependencies.')
    const [path] = pending.splice(index, 1)
    const { file, before, data } = manifests.get(path)
    if (Object.keys(data).some(key => /signature|signed/i.test(key)) ||
        data.version !== undefined && data.version !== plan.baseVersion) {
      throw Error('Review signed or independently versioned release metadata in ' + path)
    }
    let after = before
    const replace = (from, to) => {
      const literal = JSON.stringify(from)
      if (after.split(literal).length !== 2) throw Error('Ambiguous release metadata in ' + path)
      after = after.replace(literal, JSON.stringify(to))
    }
    for (const [input, old] of Object.entries(data.sha256)) {
      if (!changes.has(input)) continue
      const change = changes.get(input)
      if (old !== digest(change.before)) throw Error('Stale baseline checksum for ' + input + ' in ' + path)
      data.sha256[input] = digest(change.after)
      replace(old, data.sha256[input])
    }
    if (data.version !== undefined) {
      after = after.replace(/("version"\s*:\s*")([^"]+)"/, (_, start) => start + plan.nextVersion + '"')
      if (data.binary && data.build && !Object.hasOwn(data, 'captureVersion')) {
        after = after.replace(/"version"\s*:/, key => '"captureVersion": ' + JSON.stringify(data.version) + ', ' + key)
        data.captureVersion = data.version
      }
      data.version = plan.nextVersion
    }
    if (!isDeepStrictEqual(JSON.parse(after), data)) throw Error('Ambiguous release fields in ' + path)
    await writeFile(file, after)
    changes.set(path, { before, after })
  }
}
