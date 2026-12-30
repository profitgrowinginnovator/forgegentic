import { execFileSync } from 'node:child_process'
import { expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { approveBugFix, bugFixToken } from './studio-lifecycle.mjs'
import { candidateFingerprint, releaseFile, studioCandidates } from './studio-candidate.mjs'

it('passes the ZIP diagnosis to a fresh worker while retaining the first plan', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-recovery-'))
  try {
    const engine = join(root, 'engine')
    await writeFile(
      engine,
      `#!/bin/sh
case "$1" in
  studio-candidate-checkout)
    mkdir -p "$3/run"
    touch "$3/run/run.sqlite"
    echo '{"branch":"main","checkout":"source"}' ;;
  integration-status-summary)
    echo '{"tasks":[{"id":"implement","status":"failed","attempt":2,"acceptance_stderr":"Error: spawnSync zip ENOENT"}]}' ;;
  run) exit 0 ;;
  *) exit 1 ;;
esac
`,
      { mode: 0o700 },
    )
    const product = { id: 'workspace', repository: 'https://github.com/example/project' }
    const idea = { id: 'idea', prototype: { digest: 'preview', decision: { status: 'approved' } } }
    const service = studioCandidates(root, engine, '{"example/project":[]}')
    const start = () =>
      service.handle('candidate-start', product, idea, {
        prototypeFingerprint: candidateFingerprint(product, idea),
        scope: ['./'],
      })
    await start()
    const directory = join(root, 'candidates', (await readdir(join(root, 'candidates')))[0])
    const plan = async (n) => JSON.parse(await readFile(join(directory, 'attempt-' + n, 'plan.json'), 'utf8'))
    const first = await plan(1)
    expect(first.tasks[0].prompt).not.toContain('Bug fix only.')
    const workflow = '.github/workflows/release.yml'
    const repair = { id:'fix', productId:product.id, title:'Broken installer', description:'Fix ' + workflow }
    approveBugFix({ products:[product], ideas:[repair] }, repair, bugFixToken(product,repair), [workflow])
    await service.handle('candidate-start',product,repair,{
      prototypeFingerprint:candidateFingerprint(product,repair),scope:['./'],
    })
    const other = (await readdir(join(root,'candidates'))).find(key => join(root,'candidates',key) !== directory)
    const attempt = join(root,'candidates',other,'attempt-1')
    const correction = JSON.parse(await readFile(join(attempt,'plan.json'),'utf8'))
    expect(correction.tasks[0].scope).toEqual(['./',workflow])
    expect(correction.tasks[0].prompt).toContain('Only these GitHub workflows may change')
    expect(correction.tasks[0].prompt).toContain('Bug fix only.')
    expect(correction.tasks[0].prompt).toContain('regression test')
    expect(correction.tasks[0].acceptance).toEqual(first.tasks[0].acceptance)
    expect(correction.integration.verify).toEqual(first.integration.verify)
    await expect.poll(() => readdir(attempt)).not.toContain('active')
    expect(first.tasks[0].prompt).toContain('Authorized project paths: ["./"]')
    const failed = await service.handle('candidate-status', product, idea, {})
    expect(failed.failure).toContain('spawnSync zip ENOENT')
    await start()
    expect((await plan(2)).tasks[0].prompt).toContain('Use self-contained ZIP test fixtures')
    expect(await plan(1)).toEqual(first)
    const prior = join(directory, 'attempt-2', 'run', 'task-0-attempt-1')
    await mkdir(prior, { recursive: true })
    await writeFile(join(prior, 'diagnostic.json'), JSON.stringify({ failed_checks: ['functional'] }))
    await writeFile(
      join(prior, 'acceptance.stderr'),
      "Cannot find module '/work/apps/prototype/apps/prototype/test.mjs'",
    )
    await writeFile(
      engine,
      (await readFile(engine, 'utf8')).replace(',"acceptance_stderr":"Error: spawnSync zip ENOENT"', ''),
    )
    const retry = await service.handle('candidate-status', product, idea, {})
    expect(retry.failure).toContain('functional')
    expect(retry.failure).toContain('repeated apps/prototype')
    await start()
    expect((await plan(3)).tasks[0].prompt).toContain('repeated apps/prototype')
    for (const n of [1, 2, 3]) {
      await expect.poll(async () => readdir(join(directory, 'attempt-' + n))).not.toContain('active')
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('reports a pre-launch failure without granting review access', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-launch-'))
  try {
    const product = { repository: 'https://github.com/example/project' }
    const idea = { id: 'idea', prototype: { digest: 'preview', decision: { status: 'approved' } } }
    const service = studioCandidates(root, join(root, 'missing-engine'), '{"example/project":[]}')
    await expect(
      service.handle('candidate-start', product, idea, {
        prototypeFingerprint: candidateFingerprint(product, idea),
        scope: ['./'],
      }),
    ).rejects.toThrow()
    expect(await service.handle('candidate-status', product, idea, {})).toMatchObject({ status: 'failed' })
    await expect(service.handle('candidate-review', product, idea, {})).rejects.toThrow('locally authorized')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it.each(['candidate-refresh', 'candidate-publish'])(
  'preserves verified work on a base race during %s',
  async (action) => {
    const root = await mkdtemp(join(tmpdir(), 'studio-base-'))
    try {
      const engine = join(root, 'engine')
      const product = { repository: 'https://github.com/example/project' }
      const idea = { id: 'demo', prototype: { digest: 'preview', decision: { status: 'approved' } } }
      const service = studioCandidates(root, engine, '{"example/project":[]}')
      await writeFile(
        engine,
        `#!/bin/sh
case "$1" in
  studio-candidate-checkout)
    mkdir -p "$3/run"
    touch "$3/run/run.sqlite"
    echo '{"branch":"main","checkout":"source"}' ;;
  integration-status-summary) cat "$2/status.json" ;;
  draft-pr-plan|draft-pr)
    echo 'forgegentic: GitHub base advanced; rerun the task from the current base' >&2
    exit 1 ;;
  run) exit 0 ;;
  *) exit 1 ;;
esac
`,
        { mode: 0o700 },
      )
      await service.handle('candidate-start', product, idea, {
        scope: ['src/'],
        prototypeFingerprint: candidateFingerprint(product, idea),
      })
      const dir = join(root, 'candidates', (await readdir(join(root, 'candidates')))[0])
      const run = join(dir, 'attempt-1/run')
      const git = (...args) =>
        execFileSync(
          'git',
          [
            '-c',
            'user.name=Studio',
            '-c',
            'user.email=test@example.org',
            '-c',
            'commit.gpgsign=false',
            ...args,
          ],
          { cwd: run, encoding: 'utf8' },
        ).trim()
      git('init', '-q')
      git('commit', '--allow-empty', '-qm', 'base')
      const base = git('rev-parse', 'HEAD')
      await mkdir(join(run, 'src'))
      await writeFile(join(run, 'src/change.txt'), 'prior work\n'.repeat(15000) + 'final line\n')
      git('add', 'src')
      git('commit', '-qm', 'verified')
      const commit = git('rev-parse', 'HEAD')
      git('clone', '-q', '--bare', '.', 'repo.git')
      expect(await releaseFile(run, base, 'src/change.txt')).toBeUndefined()
      await expect(releaseFile(run, commit, 'src/change.txt')).rejects.toThrow('small tracked file')
      await expect(releaseFile(run, 'HEAD', 'src/change.txt')).rejects.toThrow('Missing release base')
      await writeFile(
        join(run, 'status.json'),
        JSON.stringify({
          tasks: [
            {
              id: 'implement',
              status: 'passed',
              attempt: 1,
              candidate: { snapshot: { base, commit, files: ['src/change.txt'] } },
            },
          ],
        }),
      )
      const review = await service.handle('candidate-review', product, idea, {})
      expect(review.baseAdvanced).toBe(true)
      expect(review.approvalKey).toBeUndefined()
      await expect(
        service.handle(action, product, idea, { commit: base, approvalKey: 'a'.repeat(64) }),
      ).rejects.toThrow()
      expect(await readdir(dir)).toEqual(['attempt-1'])
      const result = await service.handle(action, product, idea, { commit, approvalKey: 'a'.repeat(64) })
      expect(result).toMatchObject({ status: 'running', updatingBase: true })
      const next = join(dir, 'attempt-2')
      const plan = JSON.parse(await readFile(join(next, 'plan.json'), 'utf8')).tasks[0]
      expect(plan.scope).toEqual(['src/'])
      expect(plan.prompt).toContain(join(next, 'verified.patch'))
      expect(plan.acceptance).toContain('verifier-suite-run')
      expect(await readFile(join(next, 'verified.patch'), 'utf8')).toContain('+final line')
      expect(await readdir(next)).not.toContain('publication.json')
      await expect.poll(() => readdir(next)).not.toContain('active')
      await writeFile(
        join(next, 'run/status.json'),
        JSON.stringify({ tasks: [{ id: 'implement', status: 'failed', attempt: 1 }] }),
      )
      await service.handle('candidate-start', product, idea, {
        scope: ['./'],
        prototypeFingerprint: candidateFingerprint(product, idea),
      })
      const retry = join(dir, 'attempt-3')
      expect(await readFile(join(retry, 'verified.patch'))).toEqual(
        await readFile(join(next, 'verified.patch')),
      )
      expect(JSON.parse(await readFile(join(retry, 'plan.json'), 'utf8')).tasks[0].scope).toEqual(['src/'])
      await expect.poll(() => readdir(retry)).not.toContain('active')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)
