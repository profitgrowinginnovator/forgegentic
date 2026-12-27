import { expect, test, vi } from 'vitest'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test.skipIf(process.platform === 'win32')('a monitored engine outlives Studio and keeps its original executable', async () => {
  const dir = await mkdtemp(join(tmpdir(),'studio-monitor-'))
  try {
    const engine = join(dir,'original')
    await writeFile(engine, '#!/bin/sh\nfor i in 1 2 3 4 5 6 7 8 9 10; do [ -e "$4/go" ] && break; sleep 0.3; done\ncat "$0" > "$4/result"\nexit 1\n', {mode:0o700})
    await writeFile(join(dir,'active'), '')
    await promisify(execFile)(process.execPath, ['--input-type=module','-e', `
      import { launchJob } from '${new URL('./studio-job.mjs',import.meta.url).href}'
      const [dir,engine] = process.argv.slice(1)
      await launchJob(dir, engine, 'repo', 'plan', dir, process.env)
    `, dir, engine], {env:{...process.env,FORGEGENTIC_ENGINE_BUNDLED:'1'}})
    expect(await readFile(join(dir,'independent-job'),'utf8')).toBe('1')
    await expect(readFile(join(dir,'result'))).rejects.toMatchObject({code:'ENOENT'})
    await writeFile(engine, 'replaced')
    await writeFile(join(dir,'go'), '')
    await vi.waitFor(async () => {
      await expect(readFile(join(dir,'active'))).rejects.toMatchObject({code:'ENOENT'})
      await expect(readFile(join(dir,'forgegentic'))).rejects.toMatchObject({code:'ENOENT'})
    }, {timeout:4000})
    expect(await readFile(join(dir,'result'),'utf8')).toContain('#!/bin/sh')
    expect(await readFile(join(dir,'launcher-error'),'utf8')).toContain('failed')
  } finally {
    await rm(dir,{recursive:true,force:true})
  }
})
