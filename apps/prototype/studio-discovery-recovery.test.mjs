import { test, expect } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { discoveryStatus } from './studio-discovery.mjs'
import { fieldsError } from './studio-verify.mjs'

test('recover only the latest failed discovery after checking its output and scope again', async () => {
  const root = await mkdtemp(join(tmpdir(), 'discovery-'))
  try {
    const state = join(root, 'discovery', 'example', 'state')
    const attempt = join(state, 'task-0-attempt-2')
    const tree = join(attempt, 'tree')
    await mkdir(tree, { recursive: true })
    execFileSync('git', ['init', '-q', tree])
    execFileSync('sqlite3', [join(state, 'run.sqlite'),
      "create table tasks(position integer,status text,tries integer); insert into tasks values(0,'failed',2);"])
    const screens = [{title:'Start', detail:'Example', actions:[{label:'Go',next:1}]},
      {title:'End', detail:'Result', actions:[]}]
    const report = {requirements:['Show'], assumptions:[], questions:['Who?'], acceptance:['Visible']}
    await writeFile(join(tree,'forgegentic-discovery.json'),JSON.stringify({...report,prototype:{screens}}))
    await writeFile(join(attempt,'acceptance.stderr'),fieldsError)
    await writeFile(join(attempt,'outcome'),'acceptance_failed')
    const failed = {runId:'example',status:'failed',error:fieldsError}
    expect(await discoveryStatus(root,failed,true)).toMatchObject({
      status:'passed', recoveredFrom:fieldsError, result:{...report,screens},
    })
    expect((await discoveryStatus(root,{...failed,error:'Other failure'},true)).status).toBe('failed')
    await writeFile(join(tree,'unexpected.txt'),'outside scope')
    expect((await discoveryStatus(root,failed,true)).status).toBe('failed')
  } finally { await rm(root,{recursive:true,force:true}) }
})
