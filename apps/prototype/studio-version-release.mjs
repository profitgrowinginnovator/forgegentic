import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { studioDeployApprovals } from './studio-deploy-approval.mjs'
import { versionFrom } from './studio-release-handoff.mjs'
import { refreshManifests } from './studio-release-manifests.mjs'

const exec = promisify(execFile)
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const identity = (repository, pr) => createHash('sha256').update(JSON.stringify([repository, pr])).digest('hex')
const published = new Set(['released', 'release-blocked'])

function replaceVersion(section, current, next) {
  let count = 0
  const text = section.replace(/^([ \t]*version[ \t]*=[ \t]*)(["'])([^"'\r\n]+)\2([ \t]*(?:#.*)?)(\r?)$/gm,
    (line, prefix, quote, version, tail, cr) => {
      if (version !== current) return line
      count++
      return prefix + quote + next + quote + tail + cr
    })
  if (count !== 1) throw new Error('Expected one matching version declaration.')
  return text
}

export function updateReleaseVersion(source, file, current, next) {
  if (file.format === 'text') {
    if (source.trim() !== current) throw new Error('The version in the release file changed.')
    return source.replace(current, next)
  }
  if (file.format === 'json') {
    if (JSON.parse(source).version !== current) throw new Error('The version in the release file changed.')
    const matches = [...source.matchAll(/("version"\s*:\s*")([^"\\]*)(")/g)].filter(match => match[2] === current)
    if (matches.length !== 1) throw new Error('Expected one matching JSON version declaration.')
    const match = matches[0]
    const text = source.slice(0, match.index) + match[1] + next + match[3] + source.slice(match.index + match[0].length)
    if (JSON.parse(text).version !== next) throw new Error('The top-level version declaration could not be updated.')
    return text
  }
  if (file.format === 'cargo') {
    const sections = source.split(/(?=^[ \t]*\[)/m)
    const candidates = sections.filter(section => /^[ \t]*\[package\][ \t]*(?:#.*)?\r?\n/.test(section))
    if (candidates.length !== 1 || versionFrom(source, 'cargo') !== current) throw new Error('Expected one Cargo package version.')
    return sections.map(section => section === candidates[0] ? replaceVersion(section, current, next) : section).join('')
  }
  if (file.format === 'cargo-lock') {
    const entries = source.split(/(?=^\[\[package\]\][ \t]*\r?$)/m)
    const candidates = entries.filter(entry => entry.startsWith('[[package]]') && !/^source\s*=/m.test(entry) &&
      /^name\s*=\s*"([^"]+)"/m.exec(entry)?.[1] === file.package)
    if (candidates.length !== 1) throw new Error('Expected one local Cargo.lock package entry.')
    return entries.map(entry => entry === candidates[0] ? replaceVersion(entry, current, next) : entry).join('')
  }
  throw new Error('Unsupported version file format.')
}

function gitEnvironment(date) {
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1',
  }
}

function invoke(program, args, env) {
  return exec(program, args, { env, timeout: 60000, maxBuffer: 2 * 1024 * 1024 }).then(result => result.stdout.trim())
}

async function trackedVersionFile(checkout, path, optional = false) {
  if (path.split('/').some(part => !part || ['.', '..', '.git'].includes(part))) throw Error('Unsafe version path.')
  let resolved = checkout
  for (const piece of path.split('/')) {
    resolved = join(resolved, piece)
    if ((await lstat(resolved)).isSymbolicLink()) {
      if (optional) return
      throw new Error('Version files must be regular tracked files.')
    }
  }
  const file = await lstat(resolved)
  if (optional && (!file.isFile() || file.size > 1024 * 1024)) return
  if (!file.isFile() || file.size > 1024 * 1024) throw new Error('Version files must be small regular files.')
  return resolved
}

export async function verifyRelease(engine, cwd, env) {
  try {
    await exec(engine, ['verifier-suite-run'], { cwd, env, timeout:1800000, maxBuffer:16 * 1024 * 1024 })
  } catch (error) {
    const phases = [...(error.stdout || '').matchAll(/Forgegentic check: (code|functional|security|performance) failed/g)]
    const detail = phases.length ? 'Failed checks: ' + phases.map(m => m[1]).join(', ') :
      'Check the verification profile, Docker availability and build logs.'
    throw Error('Release verification failed before pushing. ' + detail)
  }
}

export async function prepareReleaseCommit(engine, checkout, git, env, operation) {
  const { plan } = operation
  const changes = new Map()
  for (const file of plan.versionFiles) {
    await git('ls-files', '--error-unmatch', '--', file.path)
    const path = await trackedVersionFile(checkout, file.path)
    const source = await readFile(path, 'utf8')
    const after = updateReleaseVersion(source, file, plan.baseVersion, plan.nextVersion)
    changes.set(file.path, { before:source, after })
    await writeFile(path, after)
  }
  const files = plan.versionFiles.map(file => file.path).sort()
  await git('add', '--', ...files)
  const changed = (await git('diff', '--cached', '--name-only')).split('\n').sort()
  if (JSON.stringify(changed) !== JSON.stringify(files)) throw new Error('Release changes must touch only configured version metadata.')
  await git('diff', '--cached', '--check')
  await git('commit', '-m', 'Prepare release ' + plan.nextVersion)
  const original = await git('rev-parse', 'HEAD')
  if (operation.target && original !== operation.target.commit) throw Error('The failed release is not the original version-only commit.')
  await refreshManifests(git, path => trackedVersionFile(checkout, path, true), changes, plan)
  const extra = [...changes.keys()].filter(path => !files.includes(path))
  if (extra.length) {
    await git('add', '--', ...extra)
    await git('diff', '--cached', '--check')
    await git('commit', '-m', 'Refresh release checksums for ' + plan.nextVersion)
  } else if (operation.target) return
  const commit = await git('rev-parse', 'HEAD')
  if (!oid.test(commit)) throw new Error('Could not identify the release commit.')
  await verifyRelease(engine, checkout, env)
  if (await git('rev-parse', 'HEAD') !== commit) throw Error('The verified release commit changed.')
  return { original, commit }
}

export async function prepareVersionPullRequest(engine, directory, operation) {
  const { repository, plan, approvedAt } = operation
  const slug = repository.slice('https://github.com/'.length)
  const env = gitEnvironment(approvedAt)
  const scratch = await mkdtemp(join(directory, 'prepare-'))
  try {
    const { checkout } = JSON.parse(await invoke(engine, ['studio-candidate-checkout', repository, scratch], env))
    const git = (...args) => invoke('git', ['-C', checkout, '-c', 'core.hooksPath=/dev/null',
      '-c', 'core.fsmonitor=false', '-c', 'commit.gpgsign=false', '-c', 'user.name=Forgegentic Studio',
      '-c', 'user.email=forgegentic-studio@users.noreply.github.com', ...args], env)
    if (await git('rev-parse', 'HEAD') !== plan.profileRevision) throw new Error('The default branch changed. Approve a fresh release plan.')
    try { await git('merge-base', '--is-ancestor', plan.revision, plan.profileRevision) }
    catch { throw new Error('The approved change is missing from the release baseline.') }
    const prepared = await prepareReleaseCommit(engine, checkout, git, env, operation)
    if (!prepared) return
    const { original, commit } = prepared
    const branch = 'forgegentic/release-' + plan.token.slice(0, 24)
    const ref = 'refs/heads/' + branch
    const gitRemote = (...args) => git('-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential',
      '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', ...args)
    const existing = await gitRemote('ls-remote', '--', repository + '.git', ref)
    if (operation.target) {
      const head = existing.split(/\s/)[0]
      if (head !== original && head !== commit) throw Error('The failed release branch changed.')
      const pull = JSON.parse(await invoke('gh', ['pr','view',operation.target.pr,'--json','state,headRefName,headRefOid,baseRefOid,isCrossRepository'], env))
      if (pull.state !== 'OPEN' || pull.isCrossRepository || pull.headRefName !== branch ||
          pull.headRefOid !== head || pull.baseRefOid !== plan.profileRevision) throw Error('The failed release PR changed.')
      if (head === original) await gitRemote('push', '--no-follow-tags', '--force-with-lease=' + ref + ':' + original,
        '--', repository + '.git', commit + ':' + ref)
      return { ...operation.target, commit }
    }
    if (existing && existing.split(/\s/)[0] !== commit) throw new Error('The release branch already points to a different commit.')
    if (!existing) await gitRemote('push', '--no-follow-tags', '--force-with-lease=' + ref + ':', '--', repository + '.git', commit + ':' + ref)
    const remote = (...args) => invoke('gh', [...args, '--repo', slug], env)
    const matching = JSON.parse(await remote('pr', 'list', '--head', branch, '--base', plan.releaseBase,
      '--state', 'all', '--json', 'url,headRefOid,state', '--limit', '10'))
    const known = matching.find(pr => pr.headRefOid === commit && (pr.state === 'OPEN' || pr.state === 'MERGED'))
    const pr = known?.url ?? await remote('pr', 'create', '--head', branch, '--base', plan.releaseBase, '--draft',
      '--title', 'Prepare release ' + plan.nextVersion, '--body', 'Version metadata for the approved release of ' + plan.revision + '.')
    return { repository, pr, commit, base: plan.releaseBase, baseCommit: plan.profileRevision, metadataVerified:true }
  } finally { await rm(scratch, { recursive: true, force: true }) }
}

export function studioVersionReleases(root, engine, handoff, remainsActive, dependencies = {}) {
  const directory = join(root, 'version-releases')
  const active = new Set()
  const read = async key => {
    try { return JSON.parse(await readFile(join(directory, key + '.json'), 'utf8')) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  async function save(key, operation) {
    const temporary = join(directory, randomUUID() + '.tmp')
    try {
      await writeFile(temporary, JSON.stringify(operation), { flag: 'wx', mode: 0o600 })
      await rename(temporary, join(directory, key + '.json'))
    } finally { await rm(temporary, { force: true }) }
  }
  const merges = dependencies.merges ?? studioDeployApprovals(directory, undefined, async target => {
    const operation = await read(target.operationKey)
    return operation?.target?.commit === target.commit && !published.has(operation.status) && await remainsActive(operation)
  }, dependencies.updates)
  const prepare = dependencies.prepare ?? (operation => prepareVersionPullRequest(engine, directory, operation))
  const verifyBase = dependencies.verifyBase ?? (async (operation, revision) => {
    const slug = operation.repository.slice('https://github.com/'.length)
    const commit = JSON.parse(await invoke('gh', ['api', '--hostname', 'github.com', 'repos/' + slug + '/commits/' + revision],
      gitEnvironment(operation.approvedAt)))
    return commit.parents?.[0]?.sha === operation.plan.profileRevision
  })

  function releaseEvidence(view) {
    const { outcomeVerified, outcomeFailures, revision, runUrl, evidence, trigger, workflow, artifactRevision, environments, external } = view
    return { outcomeVerified, outcomeFailures, revision, runUrl, evidence, trigger, workflow, artifactRevision, environments, external }
  }

  function projection(operation) {
    return { ...operation.evidence, status: operation.status, version: operation.plan.nextVersion,
      tag: operation.plan.nextTag, prUrl: operation.pr, guideUrl: operation.plan.guideUrl, releasePr: operation.target?.pr,
      deployApproval: operation.mergeStatus, releaseError: operation.error }
  }

  async function advance(key) {
    if (dependencies.updates?.paused || active.has(key)) return
    active.add(key)
    try {
      const operation = await read(key)
      if (operation?.status === 'released') {
        if (operation.evidence?.external) return
        await dependencies.onPublished?.(operation, projection(operation))
        return
      }
      if (!operation) return
      // External completion is observation only. Never dispatch from a changed head.
      if (operation.status === 'release-blocked') {
        if (!operation.target || !['commit-changed', 'merged', 'github-blocked'].includes(operation.mergeStatus)) return
        const view = await handoff(operation.repository, operation.target.pr, { action:'release-handoff-status' },
          operation.releaseRevision && {revision:operation.releaseRevision, profileKey:operation.plan.profileKey, observeOnly:true})
        if (view.status === 'release-blocked' && view.releaseError && view.releaseError !== operation.error) {
          operation.error = view.releaseError
          operation.evidence = releaseEvidence(view)
          await save(key, operation)
        }
        if (view.status !== 'released' || view.evidence !== operation.repository + '/releases/tag/' + operation.plan.nextTag ||
            view.releaseBase !== operation.target.base || view.profileKey !== operation.plan.profileKey ||
            view.version !== operation.plan.nextVersion || view.tag !== operation.plan.nextTag ||
            !oid.test(view.revision) || (operation.releaseRevision && operation.releaseRevision !== view.revision) ||
            !await verifyBase(operation, view.revision) || !await remainsActive(operation)) return
        operation.releaseRevision = view.revision
        operation.status = 'released'
        operation.mergeStatus = 'merged'
        operation.evidence = { ...releaseEvidence(view), external:true }
        delete operation.error
        await save(key, operation)
        return
      }
      try {
        if (!await remainsActive(operation)) throw new Error('The original work item or workspace is no longer active.')
        if (!operation.target) {
          operation.target = { ...await prepare(operation), operationKey: key }
          operation.status = 'release-verifying'
          await save(key, operation)
        }
        const merge = await merges.status(operation.target) ?? await merges.approve(operation.target)
        operation.mergeStatus = merge.status
        if (merge.status === 'checks-failed' && operation.target.metadataVerified) {
          operation.error = 'The local release suite passed. Review the failed GitHub checks on the verified revision.'
        } else if (merge.status === 'checks-failed' && !operation.diagnosed) {
          operation.diagnosed = true
          const repaired = await prepare(operation)
          if (repaired) {
            operation.target = { ...repaired, operationKey:key, metadataVerified:true }
            operation.mergeStatus = 'queued'
          } else {
            operation.error = 'GitHub verification failed with no stale version metadata. Review the failed project checks.'
          }
        }
        if (merge.status !== 'checks-failed') delete operation.error
        if (['base-changed', 'commit-changed', 'closed', 'cancelled', 'github-blocked'].includes(merge.status))
          throw new Error('GitHub could not merge the approved release revision. Open the release pull request for details.')
        if (merge.status !== 'merged') {
          await save(key, operation)
          return
        }
        const view = await handoff(operation.repository, operation.target.pr, { action: 'release-handoff-status' },
          operation.releaseRevision && { revision:operation.releaseRevision, profileKey:operation.plan.profileKey })
        if (view.status === 'waiting-merge') return
        if (view.version !== operation.plan.nextVersion || view.tag !== operation.plan.nextTag ||
            view.profileKey !== operation.plan.profileKey || !oid.test(view.revision)) {
          throw new Error('The release revision or repository profile changed. Publication was paused.')
        }
        if (!operation.releaseRevision) {
          if (!await verifyBase(operation, view.revision)) throw new Error('The release merged onto an unapproved base. Publication was paused.')
          operation.releaseRevision = view.revision
          await save(key, operation)
        }
        if (operation.releaseRevision !== view.revision) throw new Error('The verified release revision changed. Publication was paused.')
        if (view.status === 'approval-required') {
          await handoff(operation.repository, operation.target.pr, {
            action: 'release-handoff-start', token: view.token, revision: view.revision,
          })
          operation.status = 'requested'
        } else {
          operation.status = ['version-bump', 'ref-conflict', 'unconfigured'].includes(view.status) ? 'release-blocked' : view.status
        }
        operation.error = view.releaseError
        operation.evidence = releaseEvidence(view)
      } catch (error) {
        const message = error.message ?? ''
        operation.status = 'release-blocked'
        operation.error = error.code || message.includes('Command failed:')
          ? 'Version preparation could not complete. Review the GitHub release pull request and local repository access.' : message
      }
      await save(key, operation)
      if (operation.status === 'released' && !operation.evidence?.external) await dependencies.onPublished?.(operation, projection(operation))
    } finally { active.delete(key) }
  }

  async function reconcile() {
    const entries = await readdir(directory).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return []
    })
    for (const file of entries) if (/^[a-f0-9]{64}\.json$/.test(file)) await advance(file.slice(0, -5)).catch(() => {})
  }

  const timer = setInterval(() => void reconcile().catch(() => {}), 15000)
  timer.unref()
  return {
    async status(repository, pr) {
      const operation = await read(identity(repository, pr))
      return operation && projection(operation)
    },
    async approve(repository, pr, plan, approval) {
      if (plan.status !== 'version-bump' || !plan.nextVersion || !plan.nextTag || !plan.versionFiles ||
          approval.token !== plan.token || approval.revision !== plan.revision) {
        throw new Error('The release plan changed. Refresh it before approving.')
      }
      const key = identity(repository, pr)
      await mkdir(directory, { recursive: true, mode: 0o700 })
      try {
        await writeFile(join(directory, key + '.json'), JSON.stringify({
          repository, pr, plan, status: 'release-preparing', ideaId: approval.ideaId, productId: approval.productId,
          approvedAt: new Date().toISOString(),
        }), { flag: 'wx', mode: 0o600 })
      } catch (error) { if (error.code !== 'EEXIST') throw error }
      void advance(key).catch(() => {})
      return projection(await read(key))
    },
    reconcile,
    get busy() { return active.size > 0 || merges.busy },
    close() { clearInterval(timer); merges.close?.() },
  }
}
