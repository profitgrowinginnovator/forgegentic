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

test('a complete timed-out draft survives a second timeout only with matching scope and validation',async()=>{
  const root=await mkdtemp(join(tmpdir(),'discovery-timeout-'))
  try {
    const run=join(root,'discovery','example'), state=join(run,'state')
    const acceptance=['node','studio-verify.mjs','forgegentic-discovery.json','standard','design']
    const report={requirements:['Show'],assumptions:[],questions:['Who?'],acceptance:['Visible']}
    const discovery={runId:'example',status:'running',deadline:Date.now()+60000}
    const attempt=n=>join(state,'task-0-attempt-'+n)
    const first=join(attempt(1),'tree')
    await mkdir(first,{recursive:true})
    execFileSync('git',['init','-q',first])
    execFileSync('git',['-C',first,'-c','user.name=Test','-c','user.email=test@example.org','-c','commit.gpgsign=false','commit','-qm','base','--allow-empty'])
    const baseline=execFileSync('git',['-C',first,'rev-parse','HEAD'],{encoding:'utf8'}).trim()
    await mkdir(attempt(2))
    execFileSync('git',['clone','-q',first,join(attempt(2),'tree')])
    const db=join(state,'run.sqlite')
    execFileSync('sqlite3',[db,"create table tasks(position integer,status text,tries integer);insert into tasks values(0,'failed',2);"])
    await writeFile(join(run,'plan.json'),JSON.stringify({tasks:[{id:'discovery',attempts:2,acceptance}]}))
    for(const n of [1,2]){
      await writeFile(join(attempt(n),'outcome'),'timed_out')
      await writeFile(join(attempt(n),'diagnostic.json'),JSON.stringify({task:'discovery',baseline,outcome:'timed_out',failed_checks:[],acceptance}))
    }
    const file=join(first,acceptance[2])
    await writeFile(file,JSON.stringify(report))
    const status=()=>discoveryStatus(root,discovery)
    expect(await status()).toMatchObject({status:'passed',result:report,recoveredFrom:'Discovery reached its time budget.'})
    await writeFile(file,'{')
    expect((await status()).status).toBe('failed')
    await writeFile(file,JSON.stringify(report))
    await writeFile(join(first,'unexpected.txt'),'extra')
    expect((await status()).status).toBe('failed')
    await rm(join(first,'unexpected.txt'))
    await writeFile(join(attempt(2),'outcome'),'acceptance_failed')
    expect((await status()).status).toBe('failed')
    execFileSync('sqlite3',[db,"update tasks set status='cancelled'"])
    expect((await status()).status).toBe('cancelled')
  } finally {await rm(root,{recursive:true,force:true})}
},30000)
