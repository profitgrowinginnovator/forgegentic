import { observeReplacement, reviewEnvironments } from './studio-release-recovery.mjs'
import { releasePath, releaseWorkflow, releaseProfile } from './studio-github-checks.mjs'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const profilePath = '.forgegentic/release.json'
const triggers = new Set(['git_tag', 'github_workflow', 'on_merge', 'external'])
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[a-zA-Z0-9.-]+)?$/
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const workflowName = /^[\w.-]+\.ya?ml$/
const repoName = /^[\w.-]+\/[\w.-]+$/
const tagPrefix = /^[a-zA-Z0-9_-]{0,24}$/
const gitPath = /^[\w./-]{1,240}$/
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const notFound = error => error?.status === 404
const part = encodeURIComponent

export const releaseHandoffActions = ['release-handoff-status', 'release-handoff-start', 'release-handoff-external']

async function github(path, fields) {
  const args = ['api', '--hostname', 'github.com', path]
  if (fields) args.push('--method', 'POST', ...Object.entries(fields).flatMap(([key, value]) => ['-f', key + '=' + value]))
  try {
    const { stdout } = await exec('gh', args, { timeout: 25000, maxBuffer: 2 * 1024 * 1024 })
    return stdout.trim() ? JSON.parse(stdout) : undefined
  } catch (error) {
    const status = Number((error.stderr ?? '').match(/\(HTTP (4\d\d)\)/)?.[1])
    if (status === 429 || (status === 403 && /rate limit/i.test(error.stderr ?? ''))) {
      throw Object.assign(new Error('GitHub has rate-limited release requests.'), { status, rateLimited: true })
    }
    throw Object.assign(new Error(status === 404 ? 'GitHub resource unavailable.' :
      status === 403 ? 'GitHub denied access to the release request (403).' :
      status === 401 ? 'GitHub authentication failed (401). Sign in again.' :
      status ? 'GitHub rejected the release request (HTTP ' + status + ').' :
      'Could not reach GitHub to check the release. Refresh the release status.'), { status })
  }
}

async function optional(callback) {
  try { return await callback() }
  catch (error) { if (!notFound(error)) throw error }
}

function validPath(path) {
  return typeof path === 'string' && gitPath.test(path) && path.split('/').every(piece => piece && piece !== '..' && piece !== '.')
}

export function parseReleaseProfile(raw) {
  const profile = JSON.parse(raw)
  const allowed = ['trigger', 'policy', 'workflow', 'versionSource', 'versioning', 'guide', 'tagPrefix', 'artifact', 'registry', 'dispatchDefault', 'outcomeJobs']
  if (!profile || typeof profile !== 'object' || Array.isArray(profile) ||
      !Object.keys(profile).every(key => allowed.includes(key)) || !triggers.has(profile.trigger)) {
    throw new Error('Choose a supported trigger in ' + profilePath + '.')
  }
  const { dispatchDefault, outcomeJobs } = profile
  if (dispatchDefault !== undefined && (dispatchDefault !== true || profile.trigger !== 'github_workflow'))
    throw Error('Default branch dispatch requires a GitHub workflow.')
  if (outcomeJobs !== undefined && (profile.trigger === 'external' || !Array.isArray(outcomeJobs) ||
      !outcomeJobs.length || outcomeJobs.length > 30 || new Set(outcomeJobs).size !== outcomeJobs.length ||
      outcomeJobs.some(name => typeof name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_ .()/:-]{0,119}$/.test(name))))
    throw Error('Specify unique post-deployment job names.')
  const { trigger, policy = 'ask', workflow, versionSource, versioning, guide, tagPrefix: prefix = 'v', artifact, registry } = profile
  if (!['ask', 'observe'].includes(policy)) throw new Error('Choose ask or observe as the release policy.')
  if ((trigger === 'github_workflow' || trigger === 'on_merge' || trigger === 'git_tag') &&
      (typeof workflow !== 'string' || !workflowName.test(workflow))) throw new Error('Specify a GitHub workflow filename.')
  const versioned = trigger === 'git_tag' || (dispatchDefault && versionSource !== undefined)
  if (versioned && (!versionSource || !validPath(versionSource.path) ||
      !['cargo', 'json', 'text'].includes(versionSource.format) || typeof prefix !== 'string' || !tagPrefix.test(prefix))) {
    throw new Error('Specify a supported version file and tag prefix.')
  }
  if (artifact !== undefined && (typeof artifact !== 'string' || !/^[\w .-]{1,120}$/.test(artifact))) {
    throw new Error('Specify the exact name of the expected GitHub Actions artifact.')
  }
  if (registry !== undefined && (!versioned || registry?.provider !== 'crates.io' ||
      typeof registry.package !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(registry.package))) {
    throw new Error('Use a valid crates.io package name with a versioned release.')
  }
  if (versioning !== undefined) {
    const companions = versioning?.companions ?? []
    if (!versioned || versioning?.strategy !== 'patch' || !Array.isArray(companions) || companions.length > 4 ||
        !companions.every(file => validPath(file?.path) && file.format === 'cargo-lock' &&
          typeof file.package === 'string' && /^[a-zA-Z0-9_-]+$/.test(file.package)) ||
        ![versionSource.path, ...companions.map(file => file.path)].every(path => !path.split('/').some(item => item.startsWith('.'))) ||
        new Set([versionSource.path, ...companions.map(file => file.path)]).size !== companions.length + 1) {
      throw new Error('Specify versioning as a patch bump with distinct tracked version metadata files.')
    }
  }
  if (guide !== undefined && (!validPath(guide) || !/\.md$/i.test(guide))) throw new Error('Use a tracked Markdown file as the release guide.')
  return { trigger, policy, workflow, versionSource, versioning, guide, prefix, artifact, registry, dispatchDefault, outcomeJobs }
}

export function versionFrom(source, format) {
  if (format === 'text') return source.trim()
  if (format === 'json') return JSON.parse(source).version
  const section = source.split(/^\s*\[(?!\[)/m).find(line => line.startsWith('package]'))
  return section?.match(/^\s*version\s*=\s*["']([^"']+)["']\s*(?:#.*)?$/m)?.[1]
}

async function crateExists(registry, version, includeYanked = false) {
  const name = registry.package
  const prefix = name.length < 3 ? String(name.length)
    : name.length === 3 ? '3/' + name[0] : name.slice(0, 2) + '/' + name.slice(2, 4)
  const response = await fetch('https://index.crates.io/' + prefix + '/' + name, {
    signal: AbortSignal.timeout(10000), redirect: 'error',
  })
  if (response.status === 404) return false
  if (!response.ok) throw new Error('Could not check the crates.io publication.')
  return (await response.text()).trim().split('\n').some(line => {
    const entry = JSON.parse(line)
    return entry.vers === version && (includeYanked || !entry.yanked)
  })
}

function trustedEvidenceLink(value) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch { /* Validation happens at the caller. */ }
}

async function readRecord(path) {
  try { return JSON.parse(await readFile(path, 'utf8')) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

async function readTracked(request, path, revision) {
  const file = await optional(() => request('contents/' + path.split('/').map(part).join('/') + '?ref=' + revision))
  if (!file) return
  if (file.type !== 'file' || file.encoding !== 'base64' || file.size > 32768 || typeof file.content !== 'string') {
    throw new Error('The release configuration must be a small tracked file.')
  }
  return Buffer.from(file.content, 'base64').toString('utf8')
}

// Older default-branch publishers predate explicit versionSource support.
// Only infer the standard root Cargo layout for a versioned Binstall URL
// and a workflow publishing to both GitHub and crates.io.
async function trackedProfile(readAt, raw, revision) {
  const profile = parseReleaseProfile(raw)
  if (!profile.dispatchDefault || profile.policy !== 'ask' || profile.versionSource ||
      profile.workflow !== 'release.yml' || !profile.outcomeJobs) return profile
  const cargo = await readAt('Cargo.toml', revision)
  if (!cargo) return profile
  const sections = cargo.split(/(?=^\[)/m)
  const pkg = sections.find(s => s.startsWith('[package]'))
  const binstall = sections.find(s => s.startsWith('[package.metadata.binstall]'))
  if (!/^pkg-url\s*=\s*["'][^"'\n]*\/releases\/download\/v\{\s*version\s*\}\//m.test(binstall ?? '')) return profile
  const workflow = await readAt('.github/workflows/' + profile.workflow, revision)
  if (!workflow || !/\bgh release create\b/.test(workflow) || !/\bcargo publish\b/.test(workflow)) return profile
  const name = /^name\s*=\s*["']([a-z][a-z0-9_-]{0,63})["']/m.exec(pkg ?? '')?.[1]
  if (!name) throw Error('Configure the Cargo release package explicitly.')
  return { ...profile, versionSource:{path:'Cargo.toml',format:'cargo'},
    registry:{provider:'crates.io',package:name},
    versioning:{strategy:'patch',companions:[{path:'Cargo.lock',format:'cargo-lock',package:name}]} }
}

// Tags can change after checkout. Ask GitHub for the exact live ref and
// distinguish an absent tag from an unavailable repository or partial result.
async function liveTag(slug, tag) {
  const [owner, name] = slug.split('/')
  const query = 'query($owner:String!,$name:String!,$ref:String!){repository(owner:$owner,name:$name){ref(qualifiedName:$ref){target{oid}}}}'
  const args = ['api', '--hostname', 'github.com', 'graphql', '-f', 'query=' + query,
    '-f', 'owner=' + owner, '-f', 'name=' + name, '-f', 'ref=refs/tags/' + tag]
  const { stdout } = await exec('gh', args, { timeout: 25000, maxBuffer: 65536 }).catch(error => {
    throw Object.assign(Error('Could not check release tags.'), { rateLimited: /rate limit/i.test(error.stderr ?? '') })
  })
  const { data, errors } = JSON.parse(stdout)
  const ref = data?.repository?.ref
  if (errors?.length || (ref !== null && !oid.test(ref?.target?.oid ?? ''))) throw Error('Could not verify release tag.')
  return ref
}

async function versionUsed(request, registryExists, profile, version) {
  return Boolean(await optional(() => request('git/ref/tags/' + part(profile.prefix + version)))) ||
    Boolean(profile.registry && await registryExists(profile.registry, version, true))
}

async function nextReleaseVersion(request, registryExists, profile, baseVersion) {
  const current = typeof baseVersion === 'string' && /^(\d{1,18})\.(\d{1,18})\.(\d{1,18})$/.exec(baseVersion)
  if (!current || !profile.versioning || profile.policy !== 'ask') return
  for (let offset = 1n; offset <= 8n; offset++) {
    const version = current[1] + '.' + current[2] + '.' + (BigInt(current[3]) + offset)
    if (!await versionUsed(request, registryExists, profile, version)) return version
  }
}

// Review is read-only. A failed lookup must never yield a deployable proposal.
export async function reviewReleasePlan(repository, candidate, options) {
  try {
    return { ...candidate, releasePlan: await releaseIntent(repository, candidate, options) }
  } catch (error) {
    const review = { ...candidate }
    delete review.approvalKey
    delete review.releasePlan
    review.publicationError = error?.rateLimited
      ? 'GitHub is rate-limiting release checks. Refresh the review after the limit resets to enable deployment.'
      : 'Studio could not verify the release plan. Check the release settings and GitHub access, then refresh the review.'
    return review
  }
}

// Review sees this stable proposal before authorizing the PR or release.
export async function releaseIntent(repository, candidate, { api = github, registryExists = crateExists, readBase } = {}) {
  const slug = repository.slice('https://github.com/'.length)
  if (!repoName.test(slug) || repository !== 'https://github.com/' + slug ||
      !oid.test(candidate.commit) || !oid.test(candidate.baseCommit)) throw new Error('The verified candidate could not be pinned.')
  const request = path => api === github && path.startsWith('git/ref/tags/')
    ? liveTag(slug, decodeURIComponent(path.slice('git/ref/tags/'.length)))
    : api('repos/' + slug + '/' + path)
  const readAt = readBase ?? ((path, revision) => readTracked(request, path, revision))
  const raw = await readAt(profilePath, candidate.baseCommit)
  const profile = raw !== undefined ? await trackedProfile(readAt, raw, candidate.baseCommit) : undefined
  const plan = { mode: 'merge', profileKey: profile ? digest(profile) : undefined, workflow: profile?.workflow }
  if (profile?.policy === 'ask' && profile.trigger === 'github_workflow' && !profile.versionSource) plan.mode = 'workflow'
  if (profile?.policy === 'ask' && (profile.trigger === 'git_tag' || profile.dispatchDefault && profile.versionSource)) {
    const source = await readAt(profile.versionSource.path, candidate.baseCommit)
    const version = source !== undefined ? versionFrom(source, profile.versionSource.format) : undefined
    if (typeof version === 'string' && semver.test(version) && version.length <= 64) {
      const used = await versionUsed(request, registryExists, profile, version)
      const next = used ? await nextReleaseVersion(request, registryExists, profile, version) : version
      if (next) Object.assign(plan, { mode: used ? 'patch' : profile.dispatchDefault ? 'workflow' : 'tag', version: next, tag: profile.prefix + next })
    }
  }
  if (profile?.workflow && plan.mode !== 'merge') {
    try {
      const workflow = await readAt('.github/workflows/' + profile.workflow, candidate.baseCommit)
      const names = await reviewEnvironments(workflow ?? '', request)
      if (names.length) plan.reviewEnvironments = names
    } catch {
      plan.reviewUnknown = true
    }
  }
  return { ...plan, token: digest([repository, candidate.commit, candidate.baseCommit, plan]) }
}

// A source archive or a green workflow alone cannot close a reported defect.
export async function bugOutcome(root, idea, plan, data) {
  if ((idea.workType !== 'bug-fix' && idea.prototype?.decision?.mode !== 'bug-fix') ||
      !['released', 'workflow-succeeded'].includes(plan.status) || plan.outcomeVerified) return plan
  const token = digest([idea.productId, idea.id, idea.prototype?.digest, plan.prUrl, plan.revision, plan.artifactRevision, plan.runUrl])
  const directory = join(root, 'outcome-receipts')
  const file = join(directory, token + '.json')
  const saved = await readRecord(file)
  if (saved?.evidence) return { ...plan, status:'recorded', evidence:saved.evidence }
  if (data.action === 'release-handoff-external') {
    const evidence = trustedEvidenceLink(data.evidence)
    if (!evidence || !oid.test(plan.revision) || data.token !== token || data.revision !== plan.revision ||
        evidence === plan.evidence || evidence === plan.runUrl)
      throw Error('Provide separate HTTPS test evidence for the current deployment.')
    await mkdir(directory,{recursive:true,mode:0o700})
    await writeFile(file, JSON.stringify({ evidence, revision:plan.revision, at:new Date().toISOString() }),{flag:'wx',mode:0o600})
    return { ...plan, status:'recorded', evidence }
  }
  return { ...plan, status:'waiting-external', evidence:undefined, outcomePending:true, token,
    releaseError: 'Published. The bug remains open until you provide separate test evidence that the original failure is resolved.' }
}

export function studioReleaseHandoff(root, api = github, registryExists = crateExists) {
  async function resolve(repository, prUrl, observation) {
    const slug = repository.slice('https://github.com/'.length)
    if (!repoName.test(slug) || repository !== 'https://github.com/' + slug) throw new Error('A GitHub workspace is required.')
    const number = prUrl?.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)$/)
    if (!number || number[1].toLowerCase() !== slug.toLowerCase()) throw new Error('The draft PR does not belong to this workspace.')
    const request = (path, fields) => api('repos/' + slug + (path ? '/' + path : ''), fields)
    const pr = await request('pulls/' + number[2])
    if (!pr.merged || !oid.test(pr.merge_commit_sha ?? '')) return { status: 'waiting-merge', prUrl }
    const revision = pr.merge_commit_sha
    const readAt = (path, ref) => readTracked(request, path, ref)
    const repositoryInfo = await request('')
    const profileRevision = (await request('commits/' + part(repositoryInfo.default_branch))).sha
    if (!oid.test(profileRevision ?? '')) throw new Error('Could not pin the default branch release profile.')
    const raw = await readAt(profilePath, profileRevision)
    if (raw === undefined) return { status: 'unconfigured', revision, prUrl }
    const profile = await trackedProfile(readAt, raw, profileRevision)
    const context = { slug, revision, profile, pr: number[2], base: pr.base.ref }
    const id = digest(context)
    const record = join(root, 'release-handoffs', id + '.json')
    const result = { trigger: profile.trigger, revision, profileRevision, prUrl, workflow: profile.workflow, token: id,
      profileKey: digest(profile), releaseBase: repositoryInfo.default_branch,
      guideUrl: profile.guide && repository + '/blob/' + profileRevision + '/' + profile.guide.split('/').map(part).join('/') }
    async function versionBump() {
      if (!profile.versioning || profile.policy !== 'ask' || pr.base.ref !== result.releaseBase) return { ...result, status: 'version-bump' }
      const source = await readAt(profile.versionSource.path, profileRevision)
      const baseVersion = source === undefined ? undefined : versionFrom(source, profile.versionSource.format)
      const nextVersion = await nextReleaseVersion(request, registryExists, profile, baseVersion)
      if (!nextVersion) return { ...result, status: 'version-bump' }
      const versionFiles = [profile.versionSource, ...(profile.versioning.companions ?? [])]
      return { ...result, status: 'version-bump', nextVersion, versionFiles, nextTag: profile.prefix + nextVersion, baseVersion,
        token: digest([id, profileRevision, nextVersion]) }
    }
    if (profile.trigger === 'external') {
      const saved = await readRecord(record)
      return { ...result, record, request, status: saved ? 'recorded' : 'waiting-external', evidence: saved?.evidence }
    }

    let tag
    const versionedWorkflow = profile.dispatchDefault && profile.versionSource
    if (profile.trigger === 'git_tag' || versionedWorkflow) {
      const source = await readAt(profile.versionSource.path, revision)
      const version = source === undefined ? undefined : versionFrom(source, profile.versionSource.format)
      if (typeof version !== 'string' || !semver.test(version)) throw new Error('The merged version file must contain a valid release version.')
      tag = profile.prefix + version
      Object.assign(result, { version, tag, versionPath: profile.versionSource.path })
    }
    if (profile.dispatchDefault) {
      result.dispatchDefault = true
      if (pr.base.ref !== result.releaseBase) return { ...result, status: 'ref-conflict' }
    } else if (profile.trigger === 'github_workflow') {
      // A dedicated immutable ref keeps dispatch bound to the approved commit even if main advances.
      tag = 'forgegentic-dispatch-' + id.slice(0, 24)
      result.tag = tag
    }

    const expectedEvent = profile.trigger === 'github_workflow' ? 'workflow_dispatch' : 'push'
    async function matchingRun(sha) {
      const query = new URLSearchParams({ head_sha: sha, event: expectedEvent, per_page: '30' })
      const lookup = await optional(() => request('actions/workflows/' + part(profile.workflow) + '/runs?' + query))
      return lookup?.workflow_runs?.find(item => item.head_sha === sha && item.event === expectedEvent &&
        item.head_branch === (profile.dispatchDefault ? pr.base.ref : tag ?? pr.base.ref) && Number.isSafeInteger(item.id))
    }
    let run = await matchingRun(revision)
    // A first merge may predate setup. Only accept its direct child adding
    // exactly our two files. Keep the PR revision distinct from artifact provenance.
    if (!run && raw === releaseProfile && profileRevision !== revision && pr.base.ref === result.releaseBase) {
      const history = await request('commits?sha=' + profileRevision + '&path=' + part(profilePath) + '&per_page=1')
      const setup = history[0]
      if (setup?.parents?.length === 1 && setup.parents[0].sha === revision && oid.test(setup.sha)) {
        const commit = await request('commits/' + setup.sha)
        if (commit.sha === setup.sha && commit.files?.length === 2 &&
            [profilePath, releasePath].every(path => commit.files.some(f => f.status === 'added' && f.filename === path)) &&
            await readAt(profilePath, setup.sha) === releaseProfile && await readAt(releasePath, setup.sha) === releaseWorkflow) {
          result.artifactRevision = setup.sha
          run = await matchingRun(setup.sha)
        }
      }
    }
    if (run) result.runUrl = repository + '/actions/runs/' + run.id

    if (tag) {
      const ref = await optional(() => request('git/ref/tags/' + part(tag)))
      if (ref) {
        const resolved = ref.object?.type === 'tag' ? await request('commits/' + part('tags/' + tag)) : ref.object
        if (resolved?.sha !== revision) {
          if (observation?.revision === revision && observation.profileKey === result.profileKey &&
              versionedWorkflow && profile.registry && profile.outcomeJobs && oid.test(resolved?.sha)) {
            try {
              return await observeReplacement({ repository, request, result, profile, sha:resolved.sha, matchingRun, registryExists })
            } catch (error) {
              return { ...result, status:'release-blocked', releaseError:'The tag points to a different commit. ' +
                (error.status || error.rateLimited ? error.message : 'Replacement evidence could not be verified.') + ' No new release was started.' }
            }
          }
          return profile.trigger === 'git_tag' || versionedWorkflow ? versionBump() : { ...result, status: 'ref-conflict' }
        }
        result.tagExists = true
      }
    }

    // An older dispatch may still be waiting for approval or have failed.
    // Never retry an occupied crate version just because its tag is missing.
    if (!result.tagExists && (profile.trigger === 'git_tag' || versionedWorkflow) &&
        profile.registry && await registryExists(profile.registry, result.version, true)) return versionBump()

    if (run?.status === 'waiting') {
      const pending = await request('actions/runs/' + run.id + '/pending_deployments').catch(() => [])
      const environments = (pending ?? []).filter(item => item.reviewers?.length).map(item => item.environment?.name).filter(Boolean)
      if (environments.length) return { ...result, status:'waiting-approval', environments }
    }
    if (profile.outcomeJobs && run?.status === 'completed') {
      const report = await request('actions/runs/' + run.id + '/jobs?filter=latest&per_page=100')
      const jobs = report.jobs ?? []
      if (report.total_count !== jobs.length) return { ...result, status:'failed',
        releaseError:'GitHub returned an incomplete list of jobs. The outcome could not be verified.' }
      const missing = profile.outcomeJobs.filter(name => {
        const matches = jobs.filter(job => job.name === name)
        return matches.length !== 1 || matches[0].conclusion !== 'success' || matches[0].head_sha !== revision
      })
      if (missing.length) {
        const failures = jobs.filter(job => job.conclusion !== 'success')
        const retryable = run.conclusion === 'failure' && run.run_attempt === 1 &&
          report.total_count === jobs.length && failures.length === missing.length &&
          failures.every(job => job.head_sha === revision && missing.includes(job.name) &&
            ['failure','timed_out'].includes(job.conclusion))
        return { ...result, status: 'failed', outcomeFailures: missing,
          releaseError: 'Outcome checks incomplete: ' + missing.join(', '),
          retryRun: retryable ? run.id : undefined }
      }
      result.outcomeVerified = true
    }
    if (run?.conclusion === 'success') {
      if (profile.artifact) {
        const evidence = await request('actions/runs/' + run.id + '/artifacts')
        if (!evidence.artifacts?.some(item => item.name === profile.artifact && !item.expired)) {
          return { ...result, status: 'waiting-artifact' }
        }
      }
      if (profile.trigger === 'git_tag' || versionedWorkflow) {
        const release = await optional(() => request('releases/tags/' + part(tag)))
        if (!result.tagExists || !release || release.draft || !release.published_at ||
            profile.registry && !(await registryExists(profile.registry, result.version))) {
          return { ...result, status: 'waiting-artifact' }
        }
        result.evidence = repository + '/releases/tag/' + part(tag)
      } else if (!profile.artifact && !result.outcomeVerified) return { ...result, status: 'workflow-succeeded' }
      else result.evidence = result.runUrl
      return { ...result, status: 'released' }
    }
    if (run) return { ...result, status: run.status === 'completed' ? 'failed' : 'running' }
    if (result.tagExists && (profile.trigger === 'git_tag' || versionedWorkflow)) return { ...result, status: 'waiting-run' }
    if (profile.trigger === 'on_merge' || profile.policy === 'observe') return { ...result, status: 'waiting-run' }
    if (profile.dispatchDefault && revision !== profileRevision) return { ...result, status: 'ref-conflict', releaseError:'The default branch has advanced. Review the current revision before dispatch.' }
    if (await readRecord(record)) return { ...result, status: 'requested' }
    return { ...result, record, request, status: 'approval-required' }
  }

  return async (repository, pr, data, retryApproval) => {
    const { request, record, tagExists, ...status } = await resolve(repository, pr, data.action === 'release-handoff-status' ? retryApproval : undefined)
    if (data.action === 'release-handoff-status') {
      // Only the background reconciler holding the original approval may retry.
      if (status.retryRun && !retryApproval?.observeOnly && retryApproval?.revision === status.revision &&
          retryApproval.profileKey === status.profileKey) {
        const directory = join(root, 'release-handoffs')
        await mkdir(directory, {recursive:true, mode:0o700})
        const receipt = join(directory, status.token + '-' + status.retryRun + '.retry')
        try {
          await writeFile(receipt, JSON.stringify(status.outcomeFailures), {flag:'wx',mode:0o600})
        } catch (error) {
          if (error.code === 'EEXIST') return status
          throw error
        }
        await api('repos/' + repository.slice('https://github.com/'.length) + '/actions/runs/' +
          status.retryRun + '/rerun-failed-jobs', {})
        return { ...status, status:'running', retrying:true, releaseError:'Retrying failed outcome checks: ' + status.outcomeFailures.join(', ') }
      }
      return status
    }
    if (data.token !== status.token || data.revision !== status.revision || !record) throw new Error('The release plan changed. Refresh it before proceeding.')
    await mkdir(join(root, 'release-handoffs'), { recursive: true, mode: 0o700 })
    if (data.action === 'release-handoff-external') {
      const evidence = trustedEvidenceLink(data.evidence)
      if (status.status !== 'waiting-external' || !evidence) throw new Error('Provide an HTTPS release receipt for the reviewed revision.')
      await writeFile(record, JSON.stringify({ evidence }), { flag: 'wx', mode: 0o600 })
      return { ...status, evidence, status: 'recorded' }
    }
    if (data.action !== 'release-handoff-start' || status.status !== 'approval-required') throw new Error('Review the current release plan before starting it.')
    await writeFile(record, JSON.stringify({ requestedAt: new Date().toISOString() }), { flag: 'wx', mode: 0o600 })
    try {
      if (!tagExists && !status.dispatchDefault) await request('git/refs', { ref: 'refs/tags/' + status.tag, sha: status.revision })
      if (status.trigger === 'github_workflow') {
        await request('actions/workflows/' + part(status.workflow) + '/dispatches', status.dispatchDefault
          ? { ref: status.releaseBase, 'inputs[expected_sha]': status.revision } : { ref: status.tag })
      }
    } catch (error) {
      // Retry a rejected request. Keep the receipt when a transport failure leaves its outcome unknown.
      if ([401, 403, 404, 422].includes(error.status)) await unlink(record)
      throw error
    }
    return { ...status, status: 'requested' }
  }
}
