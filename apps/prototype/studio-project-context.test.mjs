import { expect, test, vi, onTestFinished } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectContext, saveContext } from './studio-project-context.mjs'
import { workerBlocker } from './studio-candidate.mjs'

const repository = 'https://github.com/example/project'
const pr = repository + '/pull/1'
const checkResults = { code: 'passed', security: 'passed', functional: 'passed', performance: 'passed' }

async function fixture() {
  const checkout = await mkdtemp(join(tmpdir(), 'forgegentic-context-'))
  onTestFinished(() => rm(checkout, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org',
    '-c', 'commit.gpgsign=false', ...args], { cwd: checkout, encoding: 'utf8' }).trim()
  git('init', '-q')
  async function commit(path) {
    await writeFile(join(checkout, path), 'test')
    git('add', path)
    git('commit', '-qm', 'test')
    return git('rev-parse', 'HEAD')
  }
  const sha = await commit('Cargo.toml')
  const record = { title: 'First', commit: sha, pr, status: 'passed', checkResults }
  const pull = { merged: true, merge_commit_sha: sha, head: { sha }, base: { repo: { full_name: 'example/project' } } }
  const runs = { check_runs: [] }
  const api = vi.fn(async path => path.includes('/pulls/') ? pull : runs)
  const resolve = () => projectContext({ checkout, repository, records: [record], api })
  return { checkout, commit, pull, runs, record, resolve, api }
}

test('links a passed milestone on a documentation-free checkout and freezes the local context', async () => {
  const { checkout, resolve, record } = await fixture()
  const context = await resolve()
  expect(context.evidence[0]).toMatchObject({ pr, verified: record.commit, merge: record.commit })
  await saveContext(checkout, context)
  for (const name of ['project.json', 'memory.md', 'milestones.json', 'evidence.json']) {
    expect(await readFile(join(checkout, '.forgegentic', name), 'utf8')).toContain(record.commit)
  }
  await expect(saveContext(checkout, context)).rejects.toThrow('EEXIST')
})

test('requires a passing check on a changed workflow head and rejects later application edits', async () => {
  const { checkout, commit, pull, runs, resolve } = await fixture()
  await mkdir(join(checkout, '.github/workflows'), { recursive: true })
  pull.merge_commit_sha = pull.head.sha = await commit('.github/workflows/ci.yml')
  expect((await resolve()).evidence).toEqual([])
  runs.check_runs.push({ id: 33, head_sha: pull.head.sha, app: {slug:'github-actions'},
    conclusion: 'success', details_url: repository + '/actions/runs/12/job/33' })
  expect((await resolve()).evidence[0].workflowOnly).toBe(true)
  pull.merge_commit_sha = pull.head.sha = await commit('app.rs')
  expect((await resolve()).evidence).toEqual([])
})

test('rejects missing checks, foreign PRs, open PRs and unreachable merges', async () => {
  const { record, pull, resolve, api } = await fixture()
  record.checkResults = {}
  expect((await resolve()).evidence).toEqual([])
  record.checkResults = checkResults
  record.pr = 'https://github.com/other/project/pull/1'
  expect((await resolve()).evidence).toEqual([])
  expect(api).not.toHaveBeenCalled()
  record.pr = pr
  pull.merged = false
  expect((await resolve()).evidence).toEqual([])
  pull.merged = true
  pull.merge_commit_sha = 'f'.repeat(40)
  expect((await resolve()).evidence).toEqual([])
})

test('reads the blocker from the final worker response only', () => {
  const item = { phase: 'final_answer', type: 'agent_message', text: 'BLOCKED: Missing evidence for milestone A' }
  expect(workerBlocker(JSON.stringify({item}))).toContain('milestone A')
  expect(workerBlocker(JSON.stringify({item:{...item,phase:'commentary'}}))).toBeUndefined()
})
