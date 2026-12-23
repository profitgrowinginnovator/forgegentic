import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { discoveryFiles, sourcePin } from './studio-files.mjs'

// Scheduling authority stays local, even when workspace history is shared.
export function schedules(root, run, updates) {
  const dir = join(root, 'idea-schedules')
  const digest = (data) => createHash('sha256').update(JSON.stringify(data)).digest('hex')
  const path = (product, idea) => join(dir, digest([product.repository, product.id, idea.id]) + '.json')
  const pin = (idea) =>
    digest([
      idea.title,
      idea.description,
      idea.prototype?.digest,
      idea.parentDigest,
      idea.afterId,
      sourcePin(idea),
    ])
  async function read(product, idea) {
    try {
      const entry = JSON.parse(await readFile(path(product, idea), 'utf8'))
      if (entry.pin === pin(idea)) return entry
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
  }
  async function save(product, idea, data) {
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const temp = join(dir, randomUUID() + '.tmp')
    await writeFile(
      temp,
      JSON.stringify({ ...data, productId: product.id, ideaId: idea.id, pin: pin(idea) }),
      { mode: 0o600, flag: 'wx' },
    )
    await rename(temp, path(product, idea))
  }
  async function check(product, idea, weekly) {
    const result = { weekly, checkedAt: Date.now() }
    try {
      await discoveryFiles(root, idea, product, true)
    } catch (error) {
      result.error = error.message
    }
    await save(product, idea, result)
  }
  let running = false
  async function tick() {
    if (running) return
    running = true
    try {
      const files = await readdir(dir).catch((error) => {
        if (error.code === 'ENOENT') return []
        throw error
      })
      for (const name of files.filter((f) => f.endsWith('.json'))) {
        try {
          const entry = JSON.parse(await readFile(join(dir, name), 'utf8'))
          if (entry.waiting || (entry.weekly && Date.now() - entry.checkedAt >= 7 * 86400000))
            await (updates ? updates.run(() => run(entry)) : run(entry))
        } catch (error) {
          console.warn('Scheduled idea check:', error.message)
        }
      }
    } finally {
      running = false
    }
  }
  const timer = setInterval(() => void tick().catch((error) => console.warn(error.message)), 60000)
  timer.unref()
  return { read, save, check, pin, tick, remove: (product, idea) => rm(path(product, idea), { force: true }) }
}
