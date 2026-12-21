import { mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

function directory(root, idea, product) {
  const key = createHash('sha256').update(JSON.stringify([product.repository, product.id, idea.id])).digest('hex')
  return join(root, 'idea-files', key)
}

export async function saveFiles(root, idea, product, files, limit = Number(process.env.FORGEGENTIC_FILE_BYTES)) {
  if (!Array.isArray(files)) throw new Error('Choose files again.')
  if (!files.length) return
  const dir = directory(root, idea, product)
  await mkdir(join(root, 'idea-files'), { recursive: true, mode: 0o700 })
  await mkdir(dir, { mode: 0o700 })
  const names = []
  try {
    for (const file of files) {
      const { name, data } = file ?? {}
      if (typeof name !== 'string' || !name.trim() || /[\\/\x00-\x1f]/.test(name) || ['.', '..'].includes(name))
        throw new Error('Rename ' + String(name) + ' without path separators or control characters.')
      const bytes = typeof data === 'string' && Buffer.from(data, 'base64')
      if (!bytes || bytes.toString('base64') !== data) throw new Error(name + ' could not be read. Select it again.')
      if (limit > 0 && bytes.length > limit) throw new Error(name + ' exceeds ' + limit + ' bytes. Remove it or choose a smaller file.')
      await writeFile(join(dir, String(names.length)), bytes, { flag: 'wx', mode: 0o600 })
      names.push(name)
    }
    await writeFile(join(dir, 'names.json'), JSON.stringify(names), { mode: 0o600 })
    idea.files = names
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }
}

export async function discoveryFiles(root, idea, product) {
  if (!idea.files?.length) return []
  const dir = directory(root, idea, product)
  const names = JSON.parse(await readFile(join(dir, 'names.json'), 'utf8'))
  if (JSON.stringify(names) !== JSON.stringify(idea.files)) throw new Error('Local idea files do not match.')
  const inputs = []
  let inlineBytes = 0
  for (const [index, name] of names.entries()) {
    const path = join(dir, String(index))
    inlineBytes += (await stat(path)).size + Buffer.byteLength(name) + Buffer.byteLength(path)
    if (inlineBytes > 32000) return { manifest: join(dir, 'names.json'), directory: dir }
    const bytes = await readFile(path)
    const text = bytes.toString('utf8')
    inputs.push({ name, path, text: !text.includes('\0') && Buffer.from(text).equals(bytes) ? text : undefined })
  }
  // Keep large collections out of the scheduler's command-line argument.
  if (Buffer.byteLength(JSON.stringify(inputs)) > 32000) return { manifest: join(dir, 'names.json'), directory: dir }
  return inputs
}
