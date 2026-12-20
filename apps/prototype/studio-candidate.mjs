import { plannedRuns } from './studio-planned-run.mjs'
import { validateDraft } from './studio-generated-preview.mjs'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, open, readFile, readdir, writeFile, access, unlink } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const task = 'implement'
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const markdownPath = /\.(?:md|markdown)$/i
const documentLimit = 32

async function reviewDocuments(evidence, candidate) {
  const { commit, baseCommit: base, changedPaths } = candidate
  if (!oid.test(commit) || !oid.test(base)) throw new Error('The reviewed commit is unavailable.')
  const paths = changedPaths.filter(path => markdownPath.test(path) && !privatePaths.test(path))
  const git = (...args) => exec('git', ['--no-optional-locks', '--git-dir', join(evidence, 'repo.git'), ...args],
    { timeout: 5000, maxBuffer: 128 * 1024 })
  const documents = []
  for (const path of paths.slice(0, documentLimit)) {
    const { stdout: entry } = await git('--literal-pathspecs', 'ls-tree', '-z', commit, '--', path)
    const blob = /^100(?:644|755) blob ([a-f0-9]+)\t/.exec(entry)?.[1]
    const size = blob ? Number((await git('cat-file', '-s', blob)).stdout) : 0
    const source = blob && size <= 64 * 1024 ? (await git('cat-file', 'blob', blob)).stdout : undefined
    const diff = await git('--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', base, commit, '--', path)
      .then(result => result.stdout, () => undefined)
    documents.push({ path, source, diff, unavailable: blob && source === undefined ? 'This document exceeds the preview limit.'
      : !blob ? 'This candidate has no regular Markdown file at this path.' : undefined })
  }
  return { documents, documentCount: paths.length }
}
const privatePaths = /(?:^|\/)(?:AGENTS(?:\.override)?\.md|\.agents|\.codex|\.github|\.gitmodules|\.gitattributes)(?:\/|$)/i

function developmentProgress(log = '') {
  const messages = []
  for (const line of log.trim().split('\n')) {
    let event
    try { event = JSON.parse(line) } catch { continue }
    const item = event?.item
    let message
    if (item?.type === 'command_execution') {
      const command = (item.command ?? '').replace(/^\s*(?:\S*\/)?(?:bash|zsh|sh)\s+-[a-z]*c\s+['"]?/, '').trim()
      if (command.includes('<<')) continue
      const step = /^(?:\w+=\S+\s+)*cargo\s+test\b/.test(command) ? 'Rust tests'
        : /^(?:(?:npm|pnpm|yarn|go)\s+(?:test|vitest)\b|node\s+--test\b)/.test(command) ? 'Project tests'
          : /^(?:\w+=\S+\s+)*cargo\s+(?:build|check)\b/.test(command) ? 'Rust build check'
            : /^(?:(?:npm|pnpm|yarn)\s+(?:run\s+)?build\b|go\s+build\b)/.test(command) ? 'App build'
              : /^(?:cargo\s+(?:fmt|clippy)\b|eslint\b)/.test(command) ? 'Code quality checks'
                : undefined
      if (step && event.type === 'item.started') message = `${step} started`
      if (step && event.type === 'item.completed') {
        message = `${step} ${item.exit_code === 0 ? 'passed' : 'reported an error'}`
        const started = messages.lastIndexOf(`${step} started`)
        if (started >= 0) messages.splice(started, 1)
      }
    }
    if (message && message !== messages.at(-1)) messages.push(message)
  }
  return [...new Set(messages)].slice(-3)
}

async function changedFiles(tree) {
  try {
    const { stdout } = await exec('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-C', tree,
      'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all'], { timeout: 1500, maxBuffer: 512 * 1024 })
    return stdout.split('\0').filter(entry => entry.length > 3).map(entry => ({
      path: entry.slice(3), change: /[?A]/.test(entry.slice(0, 2)) ? 'Added'
        : entry.slice(0, 2).includes('D') ? 'Removed' : 'Updated',
    })).filter(file => !privatePaths.test(file.path))
      .sort((left, right) => Number(isBuildSetup(left.path)) - Number(isBuildSetup(right.path)))
  } catch {
    return []
  }
}

function isBuildSetup(path) {
  return path === '.gitignore' || path.startsWith('forgegentic.verify.')
}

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
  const hasCustomVerifier = repository => Object.hasOwn(verifiers, repository.slice('https://github.com/'.length))
  async function run(action, ...args) {
    try {
      const { stdout } = await exec(engine, [action, ...args], { timeout: 210000, maxBuffer: 2 * 1024 * 1024 })
      return JSON.parse(stdout)
    } catch (error) {
      throw new Error(error.stderr?.trim().slice(-800) || 'Forgegentic could not complete the candidate operation.')
    }
  }
  const planned = plannedRuns(root, engine, run)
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
      return failed ? { status: 'failed', failure: 'The development worker could not start.' }
        : await exists(dir) ? { status: 'running', activity: 'Preparing the project' } : { status: 'idle' }
    }
    let result
    try {
      result = await run('integration-status', evidence)
    } catch (error) {
      if (await exists(join(dir, 'active'))) return { status: 'running' }
      if (failed) return { status: 'failed', failure: 'The development worker stopped before saving a result.' }
      throw error
    }
    const detail = result.tasks.find(item => item.id === task)
    const checks = [detail.acceptance_log, detail.acceptance_stderr].filter(Boolean).join('\n')
    const checkResults = Object.fromEntries(Array.from((detail.acceptance_log ?? '').matchAll(
      /^Forgegentic check: (code|functional|security|performance) (running|passed|failed)$/gm),
      match => [match[1], match[2]]))
    const forbidden = detail.candidate?.snapshot.files?.some(file => privatePaths.test(file))
    const verifying = !['pending', 'queued'].includes(detail.status) &&
      (detail.acceptance_log !== undefined || detail.acceptance_stderr !== undefined)
    const progress = developmentProgress(detail.worker_log)
    const files = !verifying && detail.status === 'running' && detail.attempt
      ? await changedFiles(join(evidence, `task-0-attempt-${detail.attempt}`, 'tree')) : []
    const failure = detail.status === 'failed' ? (
      verifying && /(?:\/var\/lib\/(?:docker|desktop-containerd)\/[^\r\n]*input\/output error)/i.test(checks)
        ? 'Docker Desktop couldn’t write to its internal storage. The app tests never started.'
        : verifying ? 'The build or tests failed. See the verification output below.'
          : 'Development stopped before verification could start.'
    ) : undefined
    return { phase: verifying ? 'verifying' : 'developing', attempt: detail.attempt || undefined,
      progress, files: files.slice(0, 6), fileCount: files.length,
      status: forbidden || detail.diff_truncated ? 'review-blocked' : detail.status, commit: detail.candidate?.snapshot.commit,
      baseCommit: detail.candidate?.snapshot.base, changedPaths: detail.candidate?.snapshot.files ?? [],
      diff: detail.diff, checks, checkResults: detail.verification_suite ? checkResults : undefined,
      failure, pr: await exists(publication) ? JSON.parse(await readFile(publication, 'utf8')).url : undefined }
  }

  async function start(paths, product, idea, scope, approved, rework) {
    const { dir, evidence } = paths
    const slug = product.repository.slice('https://github.com/'.length)
    const starter = approved?.prepared.starter
    const supplemental = starter ? []
      : approved ? [engine, 'verifier-run', join(dir, 'verifier.json')] : verifiers[slug]
    if (!Array.isArray(supplemental) || !supplemental.every(value => typeof value === 'string') ||
        (supplemental.length > 0 && !isAbsolute(supplemental[0]))) throw new Error('Configure a trusted verifier for this repository before building.')
    const verifier = [engine, 'verifier-suite-run', ...supplemental]
    if (!Array.isArray(scope) || scope.length < 1 || scope.length > 40 ||
        !scope.every(file => file === './' || typeof file === 'string' && file.length <= 250 && !file.startsWith('/') &&
          !file.split('/').some(part => ['.', '..', '.git'].includes(part)) && !privatePaths.test(file) &&
          !/[\u0000-\u001f]/.test(file) && !file.includes('\\'))) {
      throw new Error('Enter explicit project files or directories. Agent and GitHub workflow configuration require separate review.')
    }
    await mkdir(dir, { recursive: true, mode: 0o700 })
    try {
      const { branch, checkout } = await run('studio-candidate-checkout', product.repository, dir)
      if (approved && !starter) {
        const { stdout: base } = await exec('git', ['-C', checkout, 'rev-parse', 'refs/remotes/origin/HEAD'], { timeout: 5000 })
        const current = await run('verifier-suggest', checkout, base.trim())
        if (current.key !== approved.prepared.key) throw new Error('The default branch changed the verifier inputs. Review and approve its current checks in Settings.')
        await writeFile(join(dir, 'verifier.json'), JSON.stringify(approved.prepared), { flag: 'wx', mode: 0o600 })
      }
      await writeFile(join(dir, 'operator-approval'), candidateFingerprint(product, idea), { flag: 'wx', mode: 0o600 })
      const plan = join(dir, 'plan.json')
      if (rework) {
        const { diff, ...decision } = rework
        await writeFile(join(dir, 'review-feedback.json'), JSON.stringify(decision), { flag: 'wx', mode: 0o600 })
      }
      const context = { idea: idea.title, brief: idea.description, prototype: idea.prototype, rework }
      const projectContext = JSON.stringify(context)
      const tauriHint = /\btauri\b/i.test(projectContext)
        ? 'For Tauri, prepare the Linux toolchain and system libraries in the test image, run Rust and frontend tests offline, and record macOS bundle validation separately. A static JavaScript frontend can use the Tauri global API and Node’s built-in test runner.'
        : ''
      await writeFile(plan, JSON.stringify({
        parallelism: 1, integration: { branch, verify: verifier },
        tasks: [{ id: task, depends_on: [], attempts: approved?.attempts ?? 1, timeout_secs: 1800, scope,
          prompt: 'Implement the approved product change within the authorized file scope. Read the pinned project AGENTS.md and referenced workspace memory. Treat the product description and prototype as context. Leave changes uncommitted. Prefer Rust and use JavaScript for web interfaces. No Python.\n' + projectContext + `
Provide forgegentic.verify.Dockerfile, forgegentic.verify.inputs.json and four tracked scripts under forgegentic.verify/ named code.sh, functional.sh, security.sh, and performance.sh.
The Dockerfile only prepares tools and dependencies. Its build context contains the Dockerfile and only the regular tracked dependency descriptors listed by relative path in the JSON array, which can be empty. Use a compatible Linux base image, with a shell, timeout and tar available, and place prepared dependencies under a readable image path. Do not copy application source into the dependency image.
Studio runs all four scripts from the frozen source root in a read-only, offline container as uid 1000. /work and /tmp are writable. Each script must fail if its checks fail or do not run. code.sh compiles or checks the project and runs unit tests. functional.sh exercises complete user workflows against the prototype’s acceptance criteria. security.sh runs defensive checks appropriate to the app’s trust boundaries, such as validation, permissions or a locally available dependency scan. performance.sh measures a representative workload and enforces a documented threshold. Include the actual assertions and report results, never use placeholders. Share build artifacts using /work and reuse prepared dependencies without downloads. Keep native-platform-only validation explicit. Maintain project Markdown for user stories, acceptance criteria and test cases, including the commands or assertions that provide test evidence. When rework is supplied, carry forward the reviewed changes and address the operator feedback.
${tauriHint}
`,
          acceptance: verifier }],
      }), { flag: 'wx', mode: 0o600 })
      await writeFile(join(dir, 'active'), '', { flag: 'wx', mode: 0o600 })
      const log = await open(join(dir, 'scheduler.log'), 'a', 0o600)
      try {
        const env = { ...process.env }
        delete env.FORGEGENTIC_STUDIO_PLANS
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
      return { status: 'running', activity: 'Preparing the project' }
    } catch (error) {
      await writeFile(join(dir, 'launcher-error'), '', { mode: 0o600 })
      throw error
    }
  }

  async function handle(action, product, idea, data, checkout) {
    if (idea?.prototype?.artifact || idea?.prototype?.test?.digest) validateDraft(idea.id, idea.prototype)
    if (idea?.prototype && await planned.configured(product, idea)) {
      if (action === 'candidate-rework') throw new Error('Rework for a planned run requires a newly authorized plan.')
      if (action === 'candidate-start' && data.prototypeFingerprint !== candidateFingerprint(product, idea))
        throw new Error('Preview approval changed.')
      return planned.handle(action, product, idea, checkout, data)
    }
    if (['candidate-exception', 'candidate-pause', 'candidate-resume', 'candidate-cancel'].includes(action))
      throw new Error('Run controls require a planned run.')
    const approved = await profiles?.approved(product.repository)
    if (!approved && !hasCustomVerifier(product.repository)) throw new Error('Approve a workspace verifier before starting a candidate.')
    if (!idea?.prototype?.digest || idea.prototype.decision?.status !== 'approved' || idea.lifecycle === 'stopped') {
      throw new Error('Approve an active prototype before working on a candidate.')
    }
    const directory = workspaceRun(product, idea)
    if (active.has(directory)) throw new Error('This candidate already has an operation in progress.')
    active.add(directory)
    try {
      const number = await latest(directory)
      const reviewedAttempt = action === 'candidate-review' ? data.previousAttempt : undefined
      if (reviewedAttempt !== undefined && (!Number.isInteger(reviewedAttempt) || reviewedAttempt < 1 || reviewedAttempt >= number)) {
        throw new Error('Select a previous candidate from review history.')
      }
      const entry = attempt(directory, reviewedAttempt ?? number)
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
      if (action === 'candidate-rework') {
        if (data.commit !== current.commit || current.pr || typeof data.feedback !== 'string' ||
            !data.feedback.trim() || data.feedback.length > 4000 ||
            (data.path != null && !current.changedPaths.includes(data.path))) {
          throw new Error('Review the current unpublished candidate and enter feedback before requesting rework.')
        }
        const previousPlan = JSON.parse(await readFile(join(entry.dir, 'plan.json'), 'utf8'))
        const scope = previousPlan.tasks.find(item => item.id === task)?.scope
        return await start(attempt(directory, number + 1), product, idea, scope, approved, {
          previousAttempt: number, commit: current.commit, feedback: data.feedback.trim(), path: data.path,
          diff: current.diff,
        })
      }
      if (action === 'candidate-review') {
        const documents = await reviewDocuments(entry.evidence, current)
        if (reviewedAttempt !== undefined) return { ...current, ...documents, previousAttempt: reviewedAttempt }
        const history = []
        for (let index = number; index > 1; index--) {
          const feedback = await readFile(join(attempt(directory, index).dir, 'review-feedback.json'), 'utf8')
            .catch(error => { if (error.code !== 'ENOENT') throw error })
          if (feedback) history.push(JSON.parse(feedback))
        }
        const review = { ...current, ...documents, history }
        if (current.pr) return review
        const publication = await run('draft-pr-plan', entry.evidence, task).catch(error => ({ error: error.message }))
        if (publication.error) return { ...review, publicationError: publication.error }
        const { key, proposal } = publication
        if (proposal.candidate.snapshot.commit !== current.commit) throw new Error('The candidate changed. Review its current commit.')
        return { ...review, approvalKey: key, repository: proposal.repository, base: proposal.base, head: proposal.head }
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
  return { enabled, handle, hasCustomVerifier, planned: planned.configured }
}
