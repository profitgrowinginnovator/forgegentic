import { createHash } from 'node:crypto'

// Environment discovery is advisory. GitHub enforces the actual rules when
// the job starts, including for dynamic names we cannot infer from YAML.
export async function reviewEnvironments(workflow, request) {
  const names = new Set()
  for (const match of workflow.matchAll(/^ +environment:[ \t]*(?:\r?\n +name:[ \t]*)?['"]?([\w. -]{1,100})['"]?[ \t]*(?:#.*)?$/gm)) {
    names.add(match[1].trim())
  }
  const protectedNames = []
  for (const name of [...names].slice(0, 8)) {
    const environment = await request('environments/' + encodeURIComponent(name))
    if (environment?.protection_rules?.some(rule => rule.type === 'required_reviewers')) protectedNames.push(name)
  }
  return protectedNames
}

async function readManifest(url, asset) {
  if (!Number.isSafeInteger(asset?.size) || asset.size <= 0 || asset.size > 262144) return
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) })
  if (!response.ok || !response.body) return
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > asset.size) return
    chunks.push(chunk)
  }
  const bytes = Buffer.concat(chunks)
  if (size !== asset.size || 'sha256:' + createHash('sha256').update(bytes).digest('hex') !== asset.digest) return
  return JSON.parse(bytes.toString())
}

// Only recognize a single release-tooling correction to a versioned native
// publisher. This receipt never authorizes execution of the new revision.
export async function observeReplacement({ repository, request, result, profile, sha, matchingRun, registryExists }) {
  const { tag, version, revision } = result
  const blocked = reason => ({...result, status:'release-blocked', releaseError:
    'The tag points to a different commit. ' + reason + ' No new release was started.'})
  const allowed = new Set(['.github/workflows/' + profile.workflow, 'tools/public.mjs',
    'tests/release.rs', 'forgegentic.verify/distribution.mjs'])
  const commit = await request('commits/' + sha)
  if (commit.sha !== sha || commit.parents?.length !== 1 || commit.parents[0].sha !== revision ||
      !commit.files?.length || commit.files.some(file => file.status !== 'modified' || !allowed.has(file.filename))) {
    return blocked('The replacement is outside the approved release scope.')
  }
  const run = await matchingRun(sha)
  if (!run) return blocked('No matching replacement workflow was found.')
  result = {...result, runUrl:repository + '/actions/runs/' + run.id}
  if (run.status !== 'completed' || run.conclusion !== 'success') return blocked('The replacement workflow has not succeeded.')
  const approvals = await request('actions/runs/' + run.id + '/approvals')
  if (!Array.isArray(approvals) || !approvals.some(entry => entry.state === 'approved' &&
      entry.environments?.some(environment => environment.name === 'release'))) {
    return blocked('GitHub release approval could not be verified.')
  }
  const report = await request('actions/runs/' + run.id + '/jobs?filter=latest&per_page=100')
  if (!Array.isArray(report.jobs) || report.total_count !== report.jobs.length ||
      !profile.outcomeJobs.every(name => {
        const jobs = report.jobs.filter(job => job.name === name)
        return jobs.length === 1 && jobs[0].head_sha === sha && jobs[0].conclusion === 'success'
      })) return blocked('Required installation checks could not be verified.')
  const release = await request('releases/tags/' + encodeURIComponent(tag))
  if (release.tag_name !== tag || release.draft !== false || release.prerelease !== false || !release.published_at ||
      !Array.isArray(release.assets) || !await registryExists(profile.registry, version)) {
    return blocked('The public release or registry entry could not be verified.')
  }
  const assets = new Map(release.assets.filter(asset => asset.state === 'uploaded').map(asset => [asset.name, asset]))
  const manifest = await readManifest(repository + '/releases/download/' + encodeURIComponent(tag) + '/manifest.json', assets.get('manifest.json'))
  const rows = manifest?.rows
  if (manifest?.commit !== sha || manifest.version !== version || manifest.tag !== tag ||
      !Array.isArray(rows) || rows.length !== profile.outcomeJobs.length ||
      !profile.outcomeJobs.every(name => {
        const row = rows.find(item => 'Install ' + item.target === name)
        if (!row || row.commit !== sha || row.clean !== true || row.version !== version || !/^[a-f0-9]{64}$/.test(row.sha256)) return false
        const archive = profile.registry.package + '-' + tag + '-' + row.target + (row.target.includes('windows') ? '.zip' : '.tar.gz')
        return row.archive === archive && assets.get(archive)?.digest === 'sha256:' + row.sha256
      })) return blocked('The release manifest or archive checksums did not match.')
  return {...result, status:'released', external:true, artifactRevision:sha, outcomeVerified:true,
    evidence:repository + '/releases/tag/' + encodeURIComponent(tag)}
}
