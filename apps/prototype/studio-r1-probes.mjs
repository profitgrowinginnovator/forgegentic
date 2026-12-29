// Runs only inside a disposable Linux verifier. Never return project data or credentials.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const binary='/work/target/debug/regentic'
const origin='http://127.0.0.1:4173'
const bound=Number(process.argv[2])
const ids=['limit-'+bound,'consent-'+bound,'note-'+bound]
let server
async function restart() {
  if (server && server.exitCode===null) {
    const exited=once(server,'exit')
    server.kill()
    await exited
  }
  server=spawn(binary,['serve'],{stdio:'ignore'})
  for(let i=0;i<80;i++){
    try { if ((await fetch(origin)).ok) return } catch {}
    await delay(100)
  }
  throw Error('Studio startup failed')
}
const evidence={invoice:'new-invoice',subject:'demo-customer',amount:bound,consent:true,consentSubject:'demo-customer',note:'private-note'}
async function project(data=evidence) {
  const workspace=randomUUID()
  const owner=randomBytes(32).toString('hex')
  const reviewer=randomBytes(32).toString('hex')
  let state
  const send=async(op,body={},key=owner)=>{
    const reply=await fetch(origin+'/api',{method:'POST',headers:{origin,'content-type':'application/json'},
      body:JSON.stringify({workspace,key,op,...body}),signal:AbortSignal.timeout(5000)})
    const res=await reply.json()
    if(!reply.ok || res.error || res.locked) throw Error('Request denied '+op+' '+(body.action||''))
    state=res.invoice
    return res
  }
  const act=(action,fields={},role=owner)=>send('invoice',{version:state?.version??null,action,...fields},role)
  const review=(action,fields)=>act(action,fields,reviewer)
  const cli=(...args)=>JSON.parse(execFileSync(binary,['invoice',...args],{timeout:10000,
    env:{...process.env,REG_WORKSPACE:workspace,REG_TOKEN:owner},stdio:['ignore','pipe','pipe']}))
  await send('view')
  await act('create',{name:'Purchase '+bound})
  await act('submit',{limit:bound,ids,evidence:data})
  await send('join',{invite:(await send('invite')).invite},reviewer)
  await assert.rejects(act('approve',{reason:'self'}),/denied/)
  await review('approve',{reason:'policy checked'})
  return {send,act,review,cli,run:async()=>{
    await review('evidence')
    return (await act('run')).invoice
  }}
}
let resultsTrace
const results=[]
async function probe(id,title,fn){
  const start=Date.now()
  try {
    const observed=await fn()
    results.push({id,title,observed,ok:true,...(id===3?{trace:resultsTrace}:{})})
  }catch(error){
    results.push({id,title,ok:false,observed:error.code==='ERR_ASSERTION'?'Assertion failed':String(error.message).split('\n')[0].slice(0,150)})
  }
  results.at(-1).elapsed_ms=Date.now()-start
}
try {
  await restart()
  await probe(1,'Preview, migrate twice and restore snapshots',async()=>{
    const {send}=await project()
    const name = 'older-' + randomUUID()
    const historical = {name, policies:[{revision:1},{revision:2}], runs:[{finding:randomUUID()}]}
    const files=[{name:'cli',raw:JSON.stringify({version:1,sources:[]})},
      {name:'studio',raw:JSON.stringify({projects:[historical]})}]
    const archive=async action=>(await send('archive',{action,files})).archive
    const backup=await archive('backup')
    // Backup produces the migration preview. Inspect its plan before activation.
    assert.equal(backup.active,false)
    assert.equal(backup.copies??null,null)
    assert.deepEqual(backup.conflicts,[])
    assert.equal(backup.files.length,files.length)
    for(const [i,file] of files.entries()){
      const preview=backup.files[i]
      assert.equal(preview.raw,file.raw)
      assert.equal(preview.digest,createHash('sha256').update(file.raw).digest('hex'))
      assert.equal(preview.projects.length,1)
      assert.equal(preview.projects[0].revisions,i===0?0:2)
    }
    const first=await archive('migrate')
    assert.equal(first.active,true)
    assert.deepEqual(first.copies.map(c=>c.records),files.map(f=>JSON.parse(f.raw)))
    assert.deepEqual((await archive('migrate')).copies,first.copies)
    assert.deepEqual((await archive('restore')).files,backup.files)
    await restart()
    const restored = await send('view')
    assert.equal(restored.archive.active,false)
    assert.deepEqual(restored.archive.files,backup.files)
    const matches = restored.projects.filter(row=>row.name===name)
    assert.equal(matches.length,1,'Restore must reopen the historical project exactly once after restart')
    assert.deepEqual(matches[0].policies,historical.policies)
    assert.deepEqual(matches[0].runs,historical.runs)
    return 'Repeated migration preserved backup bytes and restore reopened both revisions and historical findings after restart'
  })
  await probe(2,'CLI upload, owner rejection, API assessment and restart',async()=>{
    const p=await project()
    writeFileSync('/tmp/upload.json',JSON.stringify(evidence))
    p.cli('upload','/tmp/upload.json')
    const before=(await p.send('view')).invoice
    await p.run()
    await p.review('decide',{result:'PASS',reason:'Reviewed evidence'})
    const prior=p.cli('report')
    await restart()
    assert.deepEqual(p.cli('report'),prior)
    assert.equal(prior.project,before.id)
    assert.equal(prior.digest,(await p.send('view')).invoice.history[0].digest)
    return 'Project and report digests retained after restart'
  })
  await probe(3,'Six fresh boundary and invalid inputs, twice',async()=>{
    const runFile='/tmp/invoice-run.json'
    writeFileSync(runFile,JSON.stringify({action:'run'}))
    const trace=[]
    for(const [amount,expected] of [[bound-1,'PASS'],[bound,'PASS'],[bound+1,'FAIL'],
      [null,'INSUFFICIENT_EVIDENCE'],['10','INSUFFICIENT_EVIDENCE'],[0,'PASS']]){
      const data={...evidence,amount,consentSubject:'other'}
      const runs=[]
      for(let i=0;i<2;i++) for(const mode of ['studio','cli']) {
        const p=await project(data)
        await p.review('evidence')
        const result=mode==='studio'?(await p.act('run')).invoice:p.cli('apply',runFile)
        runs.push(result.findings.map(f=>f.result))
      }
      for(const row of runs) assert.deepEqual(row,runs[0])
      trace.push({input:data,expected,ids,limit:bound,command:'invoice apply '+runFile,action:'run',
        studio:[runs[0],runs[2]],cli:[runs[1],runs[3]]})
      const findings=runs[0].map(result=>({result}))
      assert.equal(findings[0].result,expected)
      assert.equal(findings[1].result,'INSUFFICIENT_EVIDENCE')
    }
    resultsTrace=trace
    return 'Studio and invoice apply each ran twice on six identical fixtures. All 24 matched the oracle.'
  })
  await probe(4,'Manual review and explicit reviewed exclusion',async()=>{
    const p=await project()
    assert.equal((await p.run()).findings[2].result,'MANUAL_REVIEW')
    await assert.rejects(p.act('decide',{result:'PASS',reason:'self'}),/denied/)
    await p.review('decide',{result:'PASS',reason:'Narrative reviewed'})
    const decision=(await p.send('view')).invoice.history.at(-1).decision
    assert.equal(decision.result,'PASS')
    assert.equal(decision.reason,'Narrative reviewed')
    assert.ok(decision.actor)
    // Exclusion is a separately reviewed evidence binding, not a narrative verdict.
    const dir='/tmp/exclusion-'+randomUUID()
    const cli=(token,...args)=>execFileSync(binary,[dir,...args],{encoding:'utf8',timeout:10000,
      env:{...process.env,REG_TOKEN:token},stdio:['ignore','pipe','pipe']}).trim()
    const owner=cli('','init','owner')
    const reviewer=cli(owner,'designate','sam','auditor','retention')
    const policy='SYNTHETIC-POLICY',control='SYN-RET@1'
    cli(owner,'import','fixtures/policy.json','synthetic-only','team')
    const snapshot=dir+'/snapshot.json'
    writeFileSync(snapshot,JSON.stringify({fixture_scope:'synthetic-only',evaluation_at:'2026-12-01T12:00:00Z',retention:[{case:'case-'+bound}]}))
    const bind=token=>cli(token,'review-target',policy,'1',control,'retention','exclude',snapshot,'v1','sam','Outside approved scope')
    assert.throws(()=>bind(reviewer))
    cli(reviewer,'approve',policy,'1',control,'sam','reviewed','sufficient')
    assert.throws(()=>bind(owner))
    const pin=bind(reviewer)
    const report=JSON.parse(cli(owner,'assess',pin,snapshot))
    assert.equal(report.pin,pin)
    assert.equal(report.results.length,1)
    assert.equal(report.results[0].verdict,'NOT_APPLICABLE')
    assert.equal(report.results[0].binding.reviewer,'sam')
    assert.equal(report.results[0].binding.rationale,'Outside approved scope')
    return 'Separate review and exclusion accepted'
  })
  await probe(5,'Revision comparison, redaction and replay',async()=>{
    const p=await project()
    await p.run()
    await p.review('decide',{result:'PASS',reason:'Reviewed'})
    const first=p.cli('report')
    await p.act('revise')
    await p.act('submit',{limit:bound-1,ids,evidence})
    await p.review('approve',{reason:'review revision'})
    await p.run()
    await p.review('decide',{result:'PASS',reason:'Reviewed'})
    const latest=p.cli('report')
    assert.deepEqual(p.cli('replay'),first)
    assert.equal(first.findings[0].result,'PASS')
    assert.equal(latest.findings[0].result,'FAIL')
    assert(!JSON.stringify(latest).includes(evidence.note))
    await assert.rejects(p.act('checkAlteration'),/denied/)
    return 'Original replay and altered-input rejection checked'
  })
  await probe(6,'Restart and replay identical versioned upload',async()=>{
    const p=await project()
    const original = (await p.send('view')).invoice
    const changed={...evidence,note:'recovery-'+bound}
    const operation = {action:'upload',version:original.version,evidence:changed,requestId:randomUUID()}
    // Simulate a lost response after the write committed. Replay identical request bytes.
    await p.send('invoice',operation)
    const committed=(await p.send('view')).invoice
    assert.deepEqual(committed.evidence,changed)
    await restart()
    let retry = 'accepted'
    try { await p.send('invoice',operation) } catch { retry='refused' }
    const restored = (await p.send('view')).invoice
    const delta=restored.audit.length-original.audit.length
    // CLI upload fetches a new version for each invocation, so it issues a new command.
    assert.equal(delta,1)
    assert.deepEqual(restored,committed)
    const summary='Identical API replay '+retry+' after restart. Evidence, revision and audit preserved with one committed upload.'
    return summary
  })
  await probe(7,'Candidate launch and restart',async()=>{
    await restart()
    assert.equal((await fetch(origin)).status,200)
    return 'Linux candidate restarted and served the application'
  })
  console.log(JSON.stringify(results))
}finally{server?.kill()}
