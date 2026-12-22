import { expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { candidateFingerprint, studioCandidates } from './studio-candidate.mjs'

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
    const product = { repository: 'https://github.com/example/project' }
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
    expect(first.tasks[0].prompt).toContain('Authorized project paths: ["./"]')
    const failed = await service.handle('candidate-status', product, idea, {})
    expect(failed.failure).toContain('spawnSync zip ENOENT')
    await start()
    expect((await plan(2)).tasks[0].prompt).toContain('Use self-contained ZIP test fixtures')
    expect(await plan(1)).toEqual(first)
    const prior = join(directory, 'attempt-2', 'run', 'task-0-attempt-1')
    await mkdir(prior, { recursive: true })
    await writeFile(join(prior, 'diagnostic.json'), JSON.stringify({ failed_checks: ['functional'] }))
    await writeFile(join(prior, 'acceptance.stderr'), "Cannot find module '/work/apps/prototype/apps/prototype/test.mjs'")
    await writeFile(engine, (await readFile(engine, 'utf8')).replace(',"acceptance_stderr":"Error: spawnSync zip ENOENT"', ''))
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
