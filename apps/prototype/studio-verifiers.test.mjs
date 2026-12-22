import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { studioVerifiers } from './studio-verifiers.mjs'

const repository = 'https://github.com/example/project'
const profile = { repository, recipe: 'fixed', inputs: [['Cargo.lock', 'old']] }
const summary = { profile, base: 'before', key: 'old', checks: ['test'], checkNetwork: 'disabled' }
const saved = { summary, prepared: { profile, key: 'old', image: 'before' }, attempts: 3, autoBuild: false }
let root, service, proposed

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'verifier-refresh-'))
  const engine = join(root, 'engine')
  await mkdir(join(root, 'verifiers'))
  const name = createHash('sha256').update(repository).digest('hex')
  await writeFile(join(root, 'verifiers', name + '.json'), JSON.stringify(saved))
  await writeFile(
    engine,
    '#!' +
      process.execPath +
      '\n' +
      `
    const fs = require('node:fs')
    const [, , action, checkout, base, key] = process.argv
    const current = JSON.parse(fs.readFileSync(checkout + '/proposal'))
    if (action === 'verifier-suggest') console.log(JSON.stringify(current))
    else if (action === 'verifier-prepare' && base === current.base && key === current.key) {
      fs.appendFileSync(checkout + '/builds', key)
      if (key === 'fail') process.exit(1)
      console.log(JSON.stringify({ profile: current.profile, key, image: 'after' }))
    } else process.exit(1)
  `,
    { mode: 0o700 },
  )
  service = studioVerifiers(root, engine)
  proposed = {
    ...summary,
    base: 'after',
    key: 'new',
    profile: { ...profile, inputs: [['Cargo.lock', 'new']] },
  }
})
afterEach(async () => rm(root, { recursive: true, force: true }))

async function refresh() {
  await writeFile(join(root, 'proposal'), JSON.stringify(proposed))
  return service.forCheckout(repository, root, 'after')
}

test('concurrent restarts prepare once and preserve workspace choices', async () => {
  await writeFile(join(root, 'proposal'), JSON.stringify(proposed))
  const [first, second] = await Promise.all([1, 2].map(() => service.forCheckout(repository, root, 'after')))
  expect(first).toEqual(second)
  expect(first).toMatchObject({ attempts: 3, autoBuild: false, prepared: { key: 'new', image: 'after' } })
  expect(await service.approved(repository)).toEqual(first)
  expect(await readFile(join(root, 'builds'), 'utf8')).toBe('new')
})

test('failed preparation retains the previous image and allows another attempt', async () => {
  proposed.key = 'fail'
  await expect(refresh()).rejects.toThrow()
  expect(await service.approved(repository)).toEqual(saved)
  proposed.key = 'new'
  expect((await refresh()).prepared.key).toBe('new')
})

test('changing permissions requires a new policy decision', async () => {
  proposed.checkNetwork = 'enabled'
  await expect(refresh()).rejects.toThrow('permissions changed')
  expect(await service.approved(repository)).toEqual(saved)
})
