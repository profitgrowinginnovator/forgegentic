// The monitor owns cleanup for the entire job, independent of the HTTP server.
import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { copyFile, open, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const monitor = fileURLToPath(import.meta.url)
export function jobEngine(engine, dir) {
  if (process.env.FORGEGENTIC_ENGINE_BUNDLED !== '1') return engine
  return join(dir, process.platform === 'win32' ? 'forgegentic.exe' : 'forgegentic')
}

export async function launchJob(dir, engine, repository, plan, evidence, env) {
  const log = await open(join(dir, 'scheduler.log'), 'a', 0o600)
  const pinned = jobEngine(engine, dir)
  let copied = false
  try {
    if (engine !== pinned) {
      await copyFile(engine, pinned, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
      copied = true
      await writeFile(join(dir,'independent-job'), '1', {flag:'wx',mode:0o600})
    }
    const child = spawn(process.execPath, [monitor, dir, pinned, repository, plan, evidence], {
      detached: true, stdio: ['ignore', log.fd, log.fd, 'ipc'], env
    })
    await new Promise((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', () => reject(Error('Scheduler monitor exited before startup.')))
      child.once('message', resolve)
    })
    child.unref()
  } catch (error) {
    if (copied) await unlink(pinned).catch(() => {})
    throw error
  } finally {
    await log.close()
  }
}

if (process.argv[1] === monitor && process.send) {
  const [dir, engine, repository, plan, evidence] = process.argv.slice(2)
  const pinned = join(dir, process.platform === 'win32' ? 'forgegentic.exe' : 'forgegentic')
  try {
    const worker = spawn(engine, ['run',repository,plan,evidence], { stdio: 'inherit' })
    const result = new Promise(resolve => {
      worker.once('error', () => resolve(1))
      worker.once('exit', resolve)
    })
    if (process.connected) {
      process.send('started', () => {})
      process.disconnect()
    }
    if (await result !== 0) throw Error('Scheduler failed')
  } catch (error) {
    await writeFile(join(dir,'launcher-error'), error.message, {mode:0o600})
    process.exitCode = 1
  } finally {
    await unlink(join(dir,'active')).catch(() => {})
    if (engine === pinned) await unlink(pinned).catch(() => {})
  }
}
