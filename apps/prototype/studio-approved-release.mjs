import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const keyFor = (repository, pr) => createHash('sha256').update(JSON.stringify([repository, pr])).digest('hex')
const terminal = new Set(['released', 'workflow-succeeded', 'release-blocked', 'handoff-complete'])
const blockedMerges = new Set(['base-changed', 'commit-changed', 'closed', 'cancelled', 'github-blocked'])

async function mergeHasApprovedBase(record, revision) {
  if (!oid.test(revision)) return false
  const slug = record.repository.slice('https://github.com/'.length)
  const { stdout } = await exec('gh', ['api', '--hostname', 'github.com', 'repos/' + slug + '/commits/' + revision],
    { timeout: 20000, maxBuffer: 1024 * 1024 })
  return JSON.parse(stdout).parents?.[0]?.sha === record.target.baseCommit
}

export function studioApprovedReleases(root, handoff, merges, versions, remainsActive, verifyBase = mergeHasApprovedBase, onPublished, updates) {
  const directory = join(root, 'approved-releases')
  const running = new Set()
  const file = key => join(directory, key + '.json')
  async function read(key) {
    try { return JSON.parse(await readFile(file(key), 'utf8')) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  async function save(key, record) {
    const temporary = join(directory, randomUUID() + '.tmp')
    try {
      await writeFile(temporary, JSON.stringify(record), { flag: 'wx', mode: 0o600 })
      await rename(temporary, file(key))
    } finally { await rm(temporary, { force: true }) }
  }
  function publicationEvidence(view) {
    const {environments, artifactRevision, external, outcomeVerified, outcomeFailures, retrying,
      revision, trigger, workflow, runUrl, evidence, guideUrl} = view
    return {environments, artifactRevision, external, outcomeVerified, outcomeFailures, retrying,
      revision, trigger, workflow, runUrl, evidence, guideUrl}
  }
  function summary(record) {
    if (record.status === 'handoff-complete') return
    return { prUrl: record.target.pr, candidateCommit: record.target.commit, mergeBase: record.target.base,
      ...record.evidence, status: record.status, deployApproval: record.mergeStatus,
      version: record.intent.version, tag: record.intent.tag, releaseError: record.error }
  }

  async function advance(key) {
    if (updates?.paused || running.has(key)) return
    running.add(key)
    try {
      const record = await read(key)
      if (record?.status === 'released') {
        if (!record.evidence?.external) await onPublished?.(record.target, summary(record))
        return
      }
      if (record?.status === 'release-blocked' && record.mergeStatus === 'merged' &&
          record.intent.mode === 'workflow' && record.intent.version && record.revision && await remainsActive(record)) {
        const view = await handoff(record.repository, record.target.pr, {action:'release-handoff-status'},
          {revision:record.revision, profileKey:record.intent.profileKey, observeOnly:true})
        if (view.revision !== record.revision || view.profileKey !== record.intent.profileKey ||
            view.tag !== record.intent.tag || view.version !== record.intent.version ||
            view.workflow !== record.intent.workflow || view.releaseBase !== record.target.base) return
        if (view.status === 'released' && view.evidence === record.repository + '/releases/tag/' + record.intent.tag &&
            await verifyBase(record, view.revision) && await remainsActive(record)) {
          record.status = 'released'
          record.evidence = { ...publicationEvidence(view), external:true }
          delete record.error
          await save(key, record)
        } else if (view.status === 'release-blocked' && view.releaseError && record.error !== view.releaseError) {
          record.error = view.releaseError
          record.evidence = publicationEvidence(view)
          await save(key, record)
        }
        return
      }
      if (!record || terminal.has(record.status)) return
      try {
        if (!await remainsActive(record)) throw new Error('The approved idea or workspace is no longer active.')
        const merge = await merges.status(record.target) ?? await merges.approve(record.target)
        record.mergeStatus = merge.status
        if (blockedMerges.has(merge.status)) throw new Error('GitHub could not merge the approved change. Review the pull request for details.')
        if (merge.status === 'merged') {
          const view = await handoff(record.repository, record.target.pr, { action: 'release-handoff-status' },
            record.revision && { revision:record.revision, profileKey:record.intent.profileKey })
          if (view.status === 'waiting-merge') return
          if (!record.revision) {
            if (!await verifyBase(record, view.revision)) throw new Error('The approved change merged onto a different base.')
            record.revision = view.revision
            await save(key, record)
          }
          if (view.revision !== record.revision || view.profileKey !== record.intent.profileKey) {
            throw new Error('The approved merge revision or release profile changed. Review the current release plan.')
          }
          if (record.intent.mode === 'patch') {
            const existing = await versions.status(record.repository, record.target.pr)
            if (!existing) {
              if (view.status !== 'version-bump' || view.nextTag !== record.intent.tag ||
                  view.nextVersion !== record.intent.version || view.profileRevision !== record.revision) {
                throw new Error('The reviewed release version or baseline changed. Review the current release plan.')
              }
              await versions.approve(record.repository, record.target.pr, view, {
                token: view.token, revision: view.revision, ideaId: record.target.ideaId, productId: record.target.productId,
              })
            }
            record.status = 'handoff-complete'
          } else {
            if ((record.intent.mode === 'tag' || record.intent.mode === 'workflow' && record.intent.version) && (view.tag !== record.intent.tag || view.version !== record.intent.version) ||
                record.intent.mode === 'workflow' && view.workflow !== record.intent.workflow) {
              throw new Error('The reviewed release version or workflow changed. Review the current release plan.')
            }
            if (view.status === 'approval-required') {
              await handoff(record.repository, record.target.pr, {
                action: 'release-handoff-start', token: view.token, revision: view.revision,
              })
              record.status = 'requested'
            } else if (['version-bump', 'unconfigured', 'ref-conflict'].includes(view.status)) {
              throw new Error('The repository release plan changed. Publication was paused.')
            } else record.status = view.status
            record.error = view.releaseError
            record.evidence = publicationEvidence(view)
          }
        }
      } catch (error) {
        record.status = 'release-blocked'
        record.error = error.code ? 'GitHub could not verify the approved release. Inspect the pull request and release status.' : error.message
      }
      await save(key, record)
      if (record.status === 'released' && !record.evidence?.external) await onPublished?.(record.target, summary(record))
    } finally { running.delete(key) }
  }
  async function reconcile() {
    const entries = await readdir(directory).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return []
    })
    for (const entry of entries) if (/^[a-f0-9]{64}\.json$/.test(entry)) await advance(entry.slice(0, -5)).catch(() => {})
  }
  const timer = setInterval(() => void reconcile().catch(() => {}), 15000)
  timer.unref()

  return {
    async approve(target, intent) {
      const key = keyFor(target.repository, target.pr)
      await mkdir(directory, { recursive: true, mode: 0o700 })
      try {
        await writeFile(file(key), JSON.stringify({ repository: target.repository, target, intent,
          status: 'waiting-merge', mergeStatus: 'queued' }), { flag: 'wx', mode: 0o600 })
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
        if ((await read(key))?.intent.token !== intent.token) throw new Error('The existing deploy approval covers a different release plan.')
      }
      void advance(key).catch(() => {})
    },
    async status(repository, pr) {
      const saved = await read(keyFor(repository, pr))
      // Pre-1.0.2 dispatch receipts authorized a workflow, never a version PR.
      // Surface a fresh approval on the original merged idea, even after the
      // background reconciler has stopped the old receipt on profile change.
      if (saved?.mergeStatus === 'merged' && saved.intent.mode === 'workflow' &&
          !saved.intent.version && saved.revision && !['released','workflow-succeeded'].includes(saved.status)) {
        const plan = await handoff(repository, pr, {action:'release-handoff-status'})
        if (plan.status === 'version-bump' && plan.nextVersion && plan.revision === saved.revision &&
            plan.profileRevision === saved.revision && plan.workflow === saved.intent.workflow) return plan
      }
      return saved && summary(saved)
    },
    reconcile,
    get busy() { return running.size > 0 },
    close() { clearInterval(timer) },
  }
}
