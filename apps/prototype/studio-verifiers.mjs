import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export function studioVerifiers(root, engine) {
  const directory = join(root, 'verifiers')
  const operations = new Set()
  const file = repository => join(directory, createHash('sha256').update(repository).digest('hex') + '.json')

  async function approved(repository) {
    try {
      return JSON.parse(await readFile(file(repository), 'utf8'))
    } catch (error) {
      if (error.code === 'ENOENT') return undefined
      throw error
    }
  }

  function receipt(record, repository) {
    if (!record) return undefined
    const { key, image, starter } = record.prepared
    return { ...record.summary, key, image, repository, status: 'approved',
      starter, autoBuild: record.autoBuild, attempts: record.attempts }
  }

  async function summaries(products, bindings) {
    const connected = new Set(bindings.map(binding => binding.repository))
    const entries = await Promise.all(products.filter(product => connected.has(product.repository)).map(async product => [
      product.id, receipt(await approved(product.repository), product.repository) ?? { status: 'unconfigured' },
    ]))
    return Object.fromEntries(entries)
  }

  async function call(args, timeout = 120000) {
    try {
      const { stdout } = await exec(engine, args, { timeout, maxBuffer: 1024 * 1024 })
      return stdout.trim()
    } catch (error) {
      throw new Error(error.stderr?.trim().split('\n').at(-1) || 'The workspace verifier could not complete this operation.')
    }
  }

  async function handle(action, repository, data) {
    if (action === 'verifier-status') return receipt(await approved(repository), repository)
    const automatic = action === 'verifier-auto'
    if (automatic) {
      const saved = await approved(repository)
      if (saved) return receipt(saved, repository)
    }
    if (operations.has(repository)) throw new Error('This workspace already has a verifier operation in progress.')
    if (action === 'verifier-approve' &&
        (!/^[a-f0-9]{64}$/.test(data.key ?? '') || typeof data.autoBuild !== 'boolean' ||
         !Number.isInteger(data.attempts) || data.attempts < 1 || data.attempts > 3)) {
      throw new Error('Review the proposed checks and choose between one and three attempts.')
    }
    operations.add(repository)
    let scratch
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      scratch = await mkdtemp(join(directory, 'probe-'))
      const { checkout } = JSON.parse(await call(['studio-candidate-checkout', repository, scratch]))
      const { stdout: base } = await exec('git', ['-C', checkout, 'rev-parse', 'refs/remotes/origin/HEAD'], { timeout: 5000 })
      const args = [checkout, base.trim()]
      const { stdout } = await exec('git', ['-C', checkout, 'ls-tree', '-r', '--name-only', args[1], '--',
        'engine/Cargo.toml', 'engine/Cargo.lock', 'apps/prototype/package.json', 'apps/prototype/package-lock.json'],
      { timeout: 5000 })
      const starter = stdout.trim().split('\n').filter(Boolean).length !== 4
      const summary = starter ? {
        key: createHash('sha256').update(JSON.stringify(['project-checks-v1', repository, args[1]])).digest('hex'),
        base: args[1], checks: ['Prepare the project test environment', 'Run the project’s build and automated tests in isolation'],
      } : JSON.parse(await call(['verifier-suggest', ...args]))
      if (action === 'verifier-suggest') {
        const saved = await approved(repository)
        return { ...summary, status: 'proposed', autoBuild: saved?.autoBuild ?? true, attempts: saved?.attempts ?? 2 }
      }
      if (!automatic && data.key !== summary.key) throw new Error('The proposed checks changed. Review the current profile before approving.')
      const prepared = starter ? { key: summary.key, starter } : JSON.parse(await call(['verifier-prepare', ...args, summary.key], 15 * 60 * 1000))
      const record = { prepared, summary, autoBuild: automatic ? true : data.autoBuild, attempts: automatic ? 2 : data.attempts }
      const temporary = join(directory, randomUUID() + '.tmp')
      await writeFile(temporary, JSON.stringify(record), { flag: 'wx', mode: 0o600 })
      try {
        await rename(temporary, file(repository))
      } finally {
        await rm(temporary, { force: true })
      }
      return receipt(record, repository)
    } finally {
      operations.delete(repository)
      if (scratch) await rm(scratch, { recursive: true, force: true })
    }
  }

  return { approved, summaries, handle }
}
