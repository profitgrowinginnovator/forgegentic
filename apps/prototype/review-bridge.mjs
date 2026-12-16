import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, readFile, realpath, link, unlink } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const limit = 256 * 1024

async function readBounded(path, max = limit) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > max) throw new Error('Unsupported evidence file')
    const bytes = Buffer.alloc(max + 1)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
    if (bytesRead > max) throw new Error('Evidence exceeds the review limit')
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead))
  } finally {
    await file.close()
  }
}

async function evidence(root, taskId) {
  const { stdout } = await exec('sqlite3', ['-readonly', '-batch', '-init', '/dev/null', '-json',
    join(root, 'run.sqlite'), `SELECT json_extract(definition, '$.baseline') AS baseline,
      json_extract(definition, '$.plan.tasks') AS plan FROM run;
      SELECT position, number, outcome FROM attempts ORDER BY position, number;`],
  { timeout: 3000, maxBuffer: limit })
  const boundary = stdout.indexOf(']\n')
  if (boundary < 0) throw new Error('Missing run definition')
  const [{ baseline, plan }] = JSON.parse(stdout.slice(0, boundary + 1))
  if (!/^[a-f0-9]{40}$/.test(baseline)) throw new Error('Invalid run baseline')
  const tasks = JSON.parse(plan)
  const position = taskId ? tasks.findIndex(task => task.id === taskId) : 0
  if (position < 0) return
  const id = tasks[position].id
  const attempts = JSON.parse(stdout.slice(boundary + 2) || '[]')
  const attempt = attempts.filter(item => item.position === position).at(-1)
  if (attempt?.outcome !== 'passed' || !Number.isSafeInteger(attempt.number) || attempt.number < 1) return
  const dir = join(root, `task-${position}-attempt-${attempt.number}`)
  const tree = join(dir, 'tree')
  if (await realpath(tree) !== tree) throw new Error('Unexpected candidate directory')
  const git = async (...args) => (await exec('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false',
    '-C', tree, ...args], {
    timeout: 3000, maxBuffer: limit,
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
  })).stdout
  if (resolve(tree, (await git('rev-parse', '--git-common-dir')).trim()) !== join(root, 'repo.git') ||
      (await git('rev-parse', 'HEAD')).trim() !== baseline) throw new Error('Unexpected candidate baseline')
  const [diff, names, stdoutLog, stderrLog] = await Promise.all([
    git('diff', '--no-ext-diff', '--no-textconv', '--binary', baseline, '--'),
    git('ls-files', '--others', '--exclude-standard', '-z'),
    readBounded(join(dir, 'acceptance.stdout')),
    readBounded(join(dir, 'acceptance.stderr')),
  ])
  const untracked = []
  for (const path of names.split('\0').filter(Boolean)) {
    const file = resolve(tree, path)
    if (!file.startsWith(tree + sep) || await realpath(file) !== file) throw new Error('Unexpected artifact path')
    untracked.push({ path, contents: await readBounded(file, 64 * 1024) })
  }
  const candidate = {
    id, baseline, attempt: attempt.number, diff, untracked,
    acceptance: { outcome: attempt.outcome, stdout: stdoutLog, stderr: stderrLog },
  }
  const serialized = JSON.stringify(candidate)
  if (Buffer.byteLength(serialized) > limit) throw new Error('Evidence exceeds the review limit')
  const digest = createHash('sha256').update(serialized).digest('hex')
  const decisionPath = join(root, 'reviews', `${position}-${attempt.number}-${digest}.json`)
  let review
  try {
    review = JSON.parse(await readFile(decisionPath, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  return { candidate, brief: tasks[position].prompt, digest, review, decisionPath }
}

async function saveReview(path, decision) {
  const folder = resolve(path, '..')
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`
  try {
    const file = await open(temp, 'wx', 0o600)
    try {
      await file.writeFile(JSON.stringify(decision) + '\n')
      await file.sync()
    } finally {
      await file.close()
    }
    await link(temp, path)
  } finally {
    await unlink(temp).catch(() => {})
  }
}

export function reviewBridge(runDirectory) {
  function install(server) {
    server.middlewares.use('/api/v1/review', async (request, response) => {
      const send = (code, payload) => {
        response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        response.end(JSON.stringify(payload))
      }
      try {
        const port = request.socket.localPort
        if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(request.headers.host) ||
            !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress)) return send(403, {})
        const url = new URL(request.url, 'http://127.0.0.1')
        if (url.pathname !== '/') return send(404, {})
        if (!['GET', 'POST'].includes(request.method)) return send(405, {})
        const root = await realpath(runDirectory)
        const item = await evidence(root, url.searchParams.get('task'))
        if (!item) return send(404, { error: 'No accepted candidate is available.' })
        const { decisionPath, ...payload } = item
        if (request.method === 'GET') return send(200, payload)
        if (request.headers.origin !== `http://${request.headers.host}` ||
            request.headers['content-type'] !== 'application/json') return send(403, {})
        let body = ''
        request.setEncoding('utf8')
        for await (const chunk of request.iterator({ destroyOnReturn: false })) {
          body += chunk
          if (body.length > 4096) {
            request.resume()
            return send(413, {})
          }
        }
        let data
        try { data = JSON.parse(body) } catch { return send(400, {}) }
        if (data?.digest !== item.digest || item.review) return send(409, {})
        const { decision } = data
        const feedback = typeof data.feedback === 'string' ? data.feedback.trim() : ''
        if (!['approve', 'request_changes'].includes(decision) || feedback.length > 2000 ||
            (decision === 'request_changes' && !feedback)) return send(400, {})
        const review = { digest: item.digest, decision, feedback, recordedAt: new Date().toISOString() }
        try { await saveReview(decisionPath, review) } catch (error) {
          if (error.code === 'EEXIST') return send(409, {})
          throw error
        }
        return send(200, { ...payload, review })
      } catch {
        return send(502, { error: 'Candidate evidence could not be read or recorded.' })
      }
    })
  }
  return { name: 'forgegentic-candidate-review', configureServer: install, configurePreviewServer: install }
}
