import { checkScreens } from './studio-screen-model.mjs'
import { execFile } from 'node:child_process'
import { open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const fields = ['acceptance', 'assumptions', 'questions', 'requirements']

export async function inspectDiscovery(root, name) {
  if (name !== 'forgegentic-discovery.json') throw new Error('Unexpected output path')
  const { stdout } = await exec('git', [
    '--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--untracked-files=all', '-z',
  ], { cwd: root, maxBuffer: 8192, timeout: 3000 })
  if (stdout !== `?? ${name}\0`) throw new Error('Discovery changed paths outside its output')
  const file = await open(resolve(root, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const metadata = await file.stat()
    if (!metadata.isFile() || metadata.size > 16 * 1024) throw new Error('Invalid discovery output file')
    const bytes = Buffer.alloc(16 * 1024 + 1)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
    if (bytesRead > 16 * 1024) throw new Error('Discovery output exceeds its size limit')
    const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead)))
    if (!result || Object.keys(result).filter(key => key !== 'screens').sort().join() !== fields.join() || fields.some(field =>
      !Array.isArray(result[field]) || result[field].length > 12 || result[field].some(value =>
        typeof value !== 'string' || !value.trim() || value.length > 500
      )
    ) || ['acceptance', 'questions', 'requirements'].some(field => result[field].length === 0)) {
      throw new Error('Invalid discovery result schema')
    }
    if (result.screens !== undefined) checkScreens(result.screens)
    return result
  } finally {
    await file.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await inspectDiscovery(process.cwd(), process.argv[2])
    console.log('Discovery output and changed-file scope passed independent checks.')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
