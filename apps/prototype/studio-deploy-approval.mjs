import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const repositoryUrl = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)$/
const pollable = new Set(['queued', 'waiting-checks', 'checks-failed', 'waiting-review', 'changes-requested', 'waiting-ready', 'retrying'])
const acceptable = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL'])

const fields = 'url,state,isDraft,headRefOid,baseRefName,baseRefOid,mergeStateStatus,reviewDecision,statusCheckRollup,mergedAt'
const callGitHub = args => exec('gh', args, { timeout: 20000, maxBuffer: 2 * 1024 * 1024,
  env: { ...process.env, GH_HOST: 'github.com', GH_PROMPT_DISABLED: '1' } })
const gh = async args => {
  const { stdout } = await callGitHub(args)
  return stdout.trim() ? JSON.parse(stdout) : undefined
}

export function githubDeployApproval(command = gh) {
  return {
    defaultBranch: async repository => (await command(['repo', 'view', repository, '--json', 'defaultBranchRef'])).defaultBranchRef?.name,
    inspect: target => command(['pr', 'view', target.pr, '--json', fields]),
    ready: async target => {
      if (command === gh) await callGitHub(['pr', 'ready', target.pr])
      else await command(['pr', 'ready', target.pr])
    },
    merge: async target => {
      const slug = repositoryUrl.exec(target.repository)[1]
      const settings = await command(['api', '--hostname', 'github.com', 'repos/' + slug])
      const method = settings.allow_merge_commit ? 'merge' : settings.allow_squash_merge ? 'squash' :
        settings.allow_rebase_merge ? 'rebase' : undefined
      if (!method) throw new Error('No permitted GitHub merge method was found.')
      return command(['api', '--hostname', 'github.com', '--method', 'PUT', 'repos/' + slug + '/pulls/' +
        target.pr.split('/').at(-1) + '/merge', '-f', 'sha=' + target.commit, '-f', 'merge_method=' + method])
    },
  }
}

function identity(target) {
  const slug = repositoryUrl.exec(target.repository)?.[1]
  const number = slug && target.pr?.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)$/)
  if (!number || number[1].toLowerCase() !== slug.toLowerCase() ||
      !oid.test(target.commit) || !oid.test(target.baseCommit) || typeof target.base !== 'string' || !target.base) {
    throw new Error('Review the exact pull request commit and destination before approving deploy.')
  }
  return createHash('sha256').update(JSON.stringify([slug.toLowerCase(), number[2], target.commit, target.base, target.baseCommit])).digest('hex')
}

function checkState(pr) {
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return 'changes-requested'
  if (pr.reviewDecision === 'REVIEW_REQUIRED') return 'waiting-review'
  const checks = pr.statusCheckRollup ?? []
  const states = checks.map(check => check.status && check.status !== 'COMPLETED' ? 'PENDING' : check.conclusion || check.state)
  if (states.some(state => ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'].includes(state))) {
    return 'checks-failed'
  }
  if (!states.includes('SUCCESS') || states.some(state => !acceptable.has(state))) return 'waiting-checks'
  if (pr.mergeStateStatus === 'UNKNOWN') return 'waiting-ready'
  if (pr.mergeStateStatus !== 'CLEAN') return 'github-blocked'
}

export function studioDeployApprovals(root, provider = githubDeployApproval(), remainsApproved = async () => true, updates, onMerged) {
  const directory = join(root, 'deploy-approvals')
  const active = new Set()
  const notified = new Set()
  function notify(key,target) {
    if (!onMerged || notified.has(key)) return
    notified.add(key)
    void Promise.resolve().then(()=>onMerged(target)).catch(()=>notified.delete(key))
  }
  const path = key => join(directory, key + '.json')
  const read = async key => {
    try { return JSON.parse(await readFile(path(key), 'utf8')) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  async function update(key, target, status) {
    const temporary = join(directory, randomUUID() + '.tmp')
    try {
      await writeFile(temporary, JSON.stringify({ ...target, status }), { flag: 'wx', mode: 0o600 })
      await rename(temporary, path(key))
    } finally { await rm(temporary, { force: true }) }
  }

  async function advance(key) {
    if (updates?.paused || active.has(key)) return
    active.add(key)
    try {
      const target = await read(key)
      if (target?.status === 'merged' && identity(target) === key) notify(key,target)
      if (!target || !pollable.has(target.status) || identity(target) !== key) return
      let status
      try {
        if (!await remainsApproved(target)) {
          await update(key, target, 'cancelled')
          return
        }
        const pr = await provider.inspect(target)
        if (pr.url !== target.pr || pr.headRefOid !== target.commit || pr.baseRefName !== target.base) status = 'commit-changed'
        else if (pr.state === 'MERGED' && pr.mergedAt) status = 'merged'
        else if (pr.state !== 'OPEN') status = 'closed'
        else if (pr.baseRefOid !== target.baseCommit) status = 'base-changed'
        else if (pr.isDraft) {
          await provider.ready(target)
          status = 'waiting-ready'
        } else {
          status = checkState(pr)
          if (!status) {
            const result = await provider.merge(target)
            status = result?.merged ? 'merged' : 'github-blocked'
          }
        }
      } catch (error) {
        // A lost response can follow a successful mutation. Re-read GitHub before another attempt.
        status = /\(HTTP (?:403|405|422)\)|no permitted/i.test(error.stderr ?? error.message) ? 'github-blocked' : 'retrying'
      }
      await update(key, target, status)
      if (status === 'merged') notify(key,target)
    } finally { active.delete(key) }
  }

  async function tick() {
    const entries = await readdir(directory).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return []
    })
    for (const entry of entries) {
      if (/^[a-f0-9]{64}\.json$/.test(entry)) await advance(entry.slice(0, -5)).catch(() => {})
    }
  }
  const timer = setInterval(() => void tick().catch(() => {}), 15000)
  timer.unref()

  return {
    async target(repository, candidate) {
      const slug = repositoryUrl.exec(repository)?.[1]
      if (!slug) throw new Error('A GitHub workspace is required.')
      const target = { repository, pr: candidate.pr, commit: candidate.commit, baseCommit: candidate.baseCommit,
        base: await provider.defaultBranch(slug) }
      identity(target)
      return target
    },
    async approve(target) {
      const key = identity(target)
      await mkdir(directory, { recursive: true, mode: 0o700 })
      try { await writeFile(path(key), JSON.stringify({ ...target, status: 'queued' }), { flag: 'wx', mode: 0o600 }) }
      catch (error) { if (error.code !== 'EEXIST') throw error }
      void advance(key).catch(() => {})
      return { status: (await read(key))?.status ?? 'queued' }
    },
    async status(target) {
      const saved = await read(identity(target))
      return saved && { status: saved.status }
    },
    reconcile: tick,
    get busy() { return active.size > 0 },
    close: () => clearInterval(timer),
  }
}
