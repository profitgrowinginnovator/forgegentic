import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, open, readFile, readdir, writeFile, access, unlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const task = 'implement'
const privatePaths = /(?:^|\/)(?:AGENTS(?:\.override)?\.md|\.agents|\.codex|\.github|\.gitmodules|\.gitattributes)(?:\/|$)/i

export function candidateFingerprint(product, idea) {
  return createHash('sha256').update(JSON.stringify([
    product.repository, idea.id, idea.title, idea.description, idea.prototype,
  ])).digest('hex')
}

export function studioCandidates(root, engine, configuration, profiles) {
  const active = new Set()
  const verifiers = JSON.parse(configuration)
  if (!verifiers || Array.isArray(verifiers) || typeof verifiers !== 'object') {
    throw new Error('FORGEGENTIC_WORKSPACE_VERIFIERS must map GitHub repository names to verifier argument arrays.')
  }
  const enabled = Object.keys(verifiers).length > 0
  async function run(action, ...args) {
    try {
      const { stdout } = await exec(engine, [action, ...args], { timeout: 210000, maxBuffer: 2 * 1024 * 1024 })
      return JSON.parse(stdout)
    } catch (error) {
      throw new Error(error.stderr?.trim().slice(-800) || 'Forgegentic could not complete the candidate operation.')
    }
  }
  const workspaceRun = (product, idea) => {
    const key = createHash('sha256').update(JSON.stringify([product.repository, idea.id, idea.prototype?.digest])).digest('hex')
    return join(root, 'candidates', key)
  }
  const exists = path => access(path).then(() => true, () => false)
  function attempt(directory, number) {
    const dir = join(directory, `attempt-${number}`)
    return { dir, evidence: join(dir, 'run') }
  }
  async function latest(directory) {
    const entries = await readdir(directory).catch(error => {
      if (error.code === 'ENOENT') return []
      throw error
    })
    return Math.max(0, ...entries.filter(name => /^attempt-[1-9]\d*$/.test(name)).map(name => Number(name.slice(8))))
  }

  async function status({ dir, evidence }) {
    const publication = join(dir, 'publication.json')
    const failed = await exists(join(dir, 'launcher-error'))
    if (!await exists(join(evidence, 'run.sqlite'))) {
      return { status: failed ? 'failed' : await exists(dir) ? 'running' : 'idle' }
    }
    let result
    try {
      result = await run('integration-status', evidence)
    } catch (error) {
      if (await exists(join(dir, 'active'))) return { status: 'running' }
      if (failed) return { status: 'failed' }
      throw error
    }
    const detail = result.tasks.find(item => item.id === task)
    const checks = [detail.acceptance_log, detail.acceptance_stderr].filter(Boolean).join('\n')
    const forbidden = detail.candidate?.snapshot.files?.some(file => privatePaths.test(file))
    return { status: forbidden || detail.diff_truncated ? 'review-blocked' : detail.status, commit: detail.candidate?.snapshot.commit,
      diff: detail.diff, checks, pr: await exists(publication) ? JSON.parse(await readFile(publication, 'utf8')).url : undefined }
  }

  async function start(paths, product, idea, scope, approved) {
    const { dir, evidence } = paths
    const slug = product.repository.slice('https://github.com/'.length)
    const verifier = approved ? [engine, 'verifier-run', join(dir, 'verifier.json')] : verifiers[slug]
    if (!Array.isArray(verifier) || !verifier.every(value => typeof value === 'string') ||
        !isAbsolute(verifier[0] ?? '')) throw new Error('Configure a trusted verifier for this repository before building.')
    if (!Array.isArray(scope) || scope.length < 1 || scope.length > 40 ||
        !scope.every(file => typeof file === 'string' && file.length <= 250 && !file.startsWith('/') &&
          !file.split('/').some(part => ['.', '..', '.git'].includes(part)) && !privatePaths.test(file) &&
          !/[\u0000-\u001f]/.test(file) && !file.includes('\\'))) {
      throw new Error('Enter explicit project files or directories. Agent and GitHub workflow configuration require separate review.')
    }
    await mkdir(dir, { recursive: true, mode: 0o700 })
    try {
      const { branch, checkout } = await run('studio-candidate-checkout', product.repository, dir)
      if (approved) {
        const { stdout: base } = await exec('git', ['-C', checkout, 'rev-parse', 'refs/remotes/origin/HEAD'], { timeout: 5000 })
        const current = await run('verifier-suggest', checkout, base.trim())
        if (current.key !== approved.prepared.key) throw new Error('The default branch changed the verifier inputs. Review and approve its current checks in Settings.')
        await writeFile(join(dir, 'verifier.json'), JSON.stringify(approved.prepared), { flag: 'wx', mode: 0o600 })
      }
      await writeFile(join(dir, 'operator-approval'), candidateFingerprint(product, idea), { flag: 'wx', mode: 0o600 })
      const plan = join(dir, 'plan.json')
      const context = { idea: idea.title, brief: idea.description, prototype: idea.prototype }
      await writeFile(plan, JSON.stringify({
        parallelism: 1, integration: { branch, verify: verifier },
        tasks: [{ id: task, depends_on: [], attempts: approved?.attempts ?? 1, timeout_secs: 1800, scope,
          prompt: 'Implement the approved product change within the authorized file scope. Read the pinned project AGENTS.md and referenced workspace memory. Treat the product description and prototype as context. Leave changes uncommitted.\n' + JSON.stringify(context),
          acceptance: verifier }],
      }), { flag: 'wx', mode: 0o600 })
      await writeFile(join(dir, 'active'), '', { flag: 'wx', mode: 0o600 })
      const log = await open(join(dir, 'scheduler.log'), 'a', 0o600)
      try {
        const env = { ...process.env }
        for (const key of ['FORGEGENTIC_DATABASE_URL', 'FORGEGENTIC_GITHUB_APP', 'GH_TOKEN', 'GITHUB_TOKEN',
          'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'SSH_AUTH_SOCK']) delete env[key]
        const child = spawn(engine, ['run', checkout, plan, evidence], { stdio: ['ignore', log.fd, log.fd], env })
        const close = async code => {
          if (code !== 0) await writeFile(join(dir, 'launcher-error'), '').catch(() => {})
          await unlink(join(dir, 'active')).catch(() => {})
        }
        child.once('error', () => void close(1))
        child.once('exit', code => void close(code))
        child.unref()
      } finally {
        await log.close()
      }
      return { status: 'running' }
    } catch (error) {
      await writeFile(join(dir, 'launcher-error'), '', { mode: 0o600 })
      throw error
    }
  }

  async function handle(action, product, idea, data) {
    const approved = await profiles?.approved(product.repository)
    if (!approved && !enabled) throw new Error('Approve a workspace verifier before starting a candidate.')
    if (!idea?.prototype?.digest || idea.prototype.decision?.status !== 'approved' || idea.lifecycle === 'stopped') {
      throw new Error('Approve an active prototype before working on a candidate.')
    }
    const directory = workspaceRun(product, idea)
    if (active.has(directory)) throw new Error('This candidate already has an operation in progress.')
    active.add(directory)
    try {
      const number = await latest(directory)
      const entry = attempt(directory, number)
      if (action === 'candidate-start') {
        if (data.prototypeFingerprint !== candidateFingerprint(product, idea)) {
          throw new Error('Review the current approved prototype before building a candidate.')
        }
        if (number > 0) {
          const previous = await status(entry)
          if (['running', 'pending', 'queued'].includes(previous.status)) return previous
        }
        return await start(attempt(directory, number + 1), product, idea, data.scope, approved)
      }
      if (!number && action === 'candidate-status') return { status: 'idle' }
      const receipt = await readFile(join(entry.dir, 'operator-approval'), 'utf8').catch(() => '')
      if (receipt !== candidateFingerprint(product, idea)) throw new Error('This candidate no longer matches the locally authorized prototype.')
      const current = await status(entry)
      if (action === 'candidate-status') return current
      if (current.status !== 'passed' || !current.commit) throw new Error('A passing frozen candidate is required.')
      if (action === 'candidate-review') {
        const { key, proposal } = await run('draft-pr-plan', entry.evidence, task)
        if (proposal.candidate.snapshot.commit !== current.commit) throw new Error('The candidate changed. Review its current commit.')
        return { ...current, approvalKey: key, repository: proposal.repository, base: proposal.base, head: proposal.head }
      }
      if (data.commit !== current.commit || !/^[a-f0-9]{64}$/.test(data.approvalKey ?? '')) {
        throw new Error('Review and approve the exact candidate before publishing.')
      }
      const pr = await run('draft-pr', entry.evidence, task, data.approvalKey)
      await writeFile(join(entry.dir, 'publication.json'), JSON.stringify(pr), { mode: 0o600 })
      return { ...current, pr: pr.url }
    } finally {
      active.delete(directory)
    }
  }
  return { enabled, handle }
}
