import { discoveryFiles } from './studio-files.mjs'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdir, open, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { validateDraft } from './studio-generated-preview.mjs'

export function projectRun(plan, status) {
  const { workers, workerSeconds } = plan.budget ?? {}
  return {
    paused: status.paused, state: status.state, mode: status.mode, baseline: status.baseline,
    candidate: status.candidate?.commit, integrated: status.integrated?.commit,
    budget: { workers, workerSeconds },
    tasks: plan.tasks.map(({ id, role, depends_on, inputs }) => {
      const observed = status.tasks?.find(task => task.id === id)
      return { id, role, inputs, dependsOn: depends_on ?? [], status: observed?.status ?? 'pending',
        attempt: observed?.attempt ?? 0, commit: observed?.candidate?.snapshot?.commit,
        integrated: observed?.integrated, failure: observed?.integration_failure?.category,
        checks: [...(observed?.acceptance_log ?? '').matchAll(/^Forgegentic check: (code|functional|security|performance) (running|passed|failed)$/gm)]
          .map(([, name, result]) => ({ name, result })) }
    }),
    events: (status.events ?? []).slice(-30).map(({ seq, kind, position, attempt, recorded_at }) =>
      ({ seq, kind, position, attempt, recorded_at })),
  }
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const json = async path => JSON.parse(await readFile(path, 'utf8'))
const options = { flag: 'wx', mode: 0o600 }

// Only the installed controller supplies policy files and approved receipt pins.
// Index by frozen preview so simultaneous ideas cannot select each other's plan.
export function plannedRuns(root, engine, run) {
  const policies = JSON.parse(process.env.FORGEGENTIC_STUDIO_PLANS ?? '{}')
  const directory = (product, idea) => join(root, 'planned', sha256(JSON.stringify([
    product.repository, product.id, idea.id, idea.prototype.digest,
  ])))
  async function configured(product, idea) {
    return Object.hasOwn(policies, idea.prototype.digest) ||
      await readFile(join(directory(product, idea), 'projection.json')).then(() => true, error => {
        if (error.code !== 'ENOENT') throw error
        return false
      })
  }
  async function handle(action, product, idea, checkout, input, acceptance) {
    const preview = idea.prototype
    validateDraft(idea.id, preview)
    if (!preview.artifact || preview.decision?.status !== 'approved' || (preview.test && preview.test.digest !== preview.digest) ||
        idea.lifecycle === 'stopped') throw new Error('Approve the current preview before starting work.')
    const dir = directory(product, idea)
    const evidence = join(dir, 'run')
    const file = join(dir, 'projection.json')
    const saved = await json(file).catch(error => {
      if (error.code !== 'ENOENT') throw error
    })
    if (!saved) {
      if (action === 'candidate-status') return { status: 'idle' }
      if (action !== 'candidate-start') throw new Error('No planned run.')
      const config = policies[preview.digest]
      if (config.productId !== product.id || config.ideaId !== idea.id || config.repository !== product.repository ||
          !checkout || !/^[0-9a-f]{64}$/.test(config.digest)) throw new Error('Workspace authorization mismatch.')
      const policy = await json(config.policy)
      const request = await json(config.request)
      const bytes = await readFile(config.receipt)
      const receipt = JSON.parse(bytes)
      if (sha256(bytes) !== config.digest || policy.repository !== await realpath(checkout) ||
          receipt.repository !== policy.repository || receipt.branch !== policy.integration.branch)
        throw new Error('The authorized repository, receipt or destination changed.')
      const native = await run('plan', 'compile', config.request, config.policy)
      if (sha256(JSON.stringify(native)) !== receipt.plan_sha256) throw new Error('The approved plan changed.')
      const tasks = native.tasks.map(({ id, depends_on }) => ({
        id, depends_on, inputs: config.taskSources?.[id], role: request.tasks.find(item => item.id === id).role,
      }))
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeFile(file, JSON.stringify({ tasks, acceptance, branch: receipt.branch, baseline: receipt.baseline,
        budget: { workers: native.parallelism, workerSeconds: receipt.max_worker_seconds } }), options)
      const log = await open(join(dir, 'controller.log'), 'a', 0o600)
      try {
        const env = { ...process.env }
        for (const key of Object.keys(env)) if (/TOKEN|SECRET|FORGEGENTIC_|SSH_AUTH_SOCK/.test(key)) delete env[key]
        if (acceptance) env.FORGEGENTIC_ACCEPTANCE = JSON.stringify(acceptance)
        if (idea.sources) {
          const files = await discoveryFiles(root,idea,product,true)
          env.FORGEGENTIC_READER = new URL('./studio-files.mjs',import.meta.url).href
          env.FORGEGENTIC_MANIFEST = files.manifest
          env.FORGEGENTIC_MANIFEST_SHA256 = files.sha256
        }
        const child = spawn(engine, ['plan', 'start', config.request, config.policy, evidence, config.receipt, config.digest],
          { detached: true, stdio: ['ignore', log.fd, log.fd], env })
        child.once('error', () => void writeFile(join(dir, 'exit'), 'launch failed', options).catch(() => {}))
        child.once('close', code => void writeFile(join(dir, 'exit'), String(code), options).catch(() => {}))
        child.unref()
      } finally { await log.close() }
      return { status: 'running' }
    }
    if (action === "candidate-resume" && JSON.stringify(acceptance) !== JSON.stringify(saved.acceptance))
      throw Error("Acceptance evidence changed. Authorize a fresh plan.")
    const command = { 'candidate-pause': 'run-pause', 'candidate-resume': 'run-resume', 'candidate-cancel': 'run-cancel',
      'candidate-exception': 'run-status', 'candidate-status': 'run-status', 'candidate-start': 'run-status' }[action]
    if (!command) throw new Error('A planned run cannot authorize publication.')
    const exited = await readFile(join(dir, 'exit'), 'utf8').catch(() => undefined)
    if (exited !== undefined && command !== 'run-status') throw new Error('The controller has stopped.')
    let status
    try { status = await run(command, evidence) }
    catch (error) {
      if (command !== 'run-status') throw error
      if (exited !== undefined) return { status: 'failed', failure: 'The controller stopped before recording a run. Check the local controller log.' }
      throw error
    }
    const integration = await run('integration-status', evidence)
    if (status.baseline !== saved.baseline || integration.branch !== saved.branch)
      throw new Error('Run identity changed.')
    const projection = projectRun(saved, { ...status, mode: 'planned', tasks: integration.tasks.map(task => ({
      ...task, integration_failure: status.tasks.find(item => item.id === task.id)?.integration_failure,
    })) })
    // A review can accept the hold or reject this candidate. Neither can
    // move the destination or replace the approved controller receipt.
    const exceptions = []
    for (const task of status.tasks) {
      if (!task.integration_failure || task.status !== 'passed') continue
      const detail = integration.tasks.find(item => item.id === task.id)
      if (!detail?.proposal || detail.proposal.branch !== saved.branch || !detail.key ||
          !status.expected || !detail.candidate?.snapshot.commit) continue
      const evidence = { preview: preview.digest, baseline: saved.baseline, branch: saved.branch,
        expected: status.expected, destination: detail.proposal.expected, task: task.id, attempt: task.attempt,
        candidate: detail.candidate.snapshot.commit, proposal: detail.key, failure: task.integration_failure }
      const digest = sha256(JSON.stringify(evidence))
      const path = join(dir, 'review-' + digest + '.json')
      if (action === 'candidate-exception' && input.digest === digest) {
        if (!['hold', 'reject'].includes(input.decision)) throw new Error('Unknown review action.')
        await writeFile(path, JSON.stringify({ digest, evidence, decision: input.decision, at: new Date().toISOString() }), options)
      }
      const review = await json(path).catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
      exceptions.push({ digest, task: task.id, expected: evidence.expected, destination: evidence.destination,
        reason: task.integration_failure.category, decision: review?.decision })
    }
    if (action === 'candidate-exception' && !exceptions.some(item => item.digest === input.digest))
      throw new Error('The destination or evidence changed. Refresh the run before deciding.')
    const complete = status.tasks.every(task => task.status === 'integrated')
    const failed = status.tasks.some(task => ['failed','blocked','rejected'].includes(task.status))
    const waiting = status.tasks.some(task => task.integration_failure && task.status === 'passed')
    const active = status.tasks.some(task => task.status === 'running')
    const state = complete ? 'integrated' : active ? 'running' : status.cancel_requested ? 'cancelled'
      : waiting ? 'blocked' : failed || exited !== undefined ? 'failed' : 'running'
    return { status: state, run: { ...projection, exceptions, state, branch: saved.branch, paused: status.paused, cancelling: status.cancel_requested },
      phase: integration.tasks.some(task => task.status === 'running' && task.acceptance_log !== undefined)
        ? 'verifying' : 'developing' }
  }
  return { configured, handle }
}
