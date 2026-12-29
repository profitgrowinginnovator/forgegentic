import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, onTestFinished } from 'vitest'
import { accepted, freeze, inventory, packageGate, prerequisites, qualify, recordDecision } from './studio-acceptance.mjs'

const sha = b=>createHash('sha256').update(b).digest('hex')
const repo = 'https://github.com/example/regentic'
const merge = 'a'.repeat(40)
const version = '1.0.3'
const lock = Buffer.from('{"version":"0.5.4"}')
const gate = {name:'R2',digest:'b'.repeat(64)}
const history = acceptance=>({project:{base:merge,repository:repo},evidence:[{merge,acceptance,pr:repo+'/pull/11'}]})
const ref = (uri,b)=>({uri,bytes:Buffer.byteLength(b),sha256:sha(b)})
async function temp() {
  const path = await mkdtemp(join(tmpdir(),'acceptance-'))
  onTestFinished(()=>rm(path,{recursive:true,force:true}))
  return path
}
async function submit(root,name,criteria,repository=repo) {
  const dir = await temp()
  const cases = criteria ?? Array.from({length:name==='FG'?9:7},(_,i)=>({id:name+'-A0'+(i+1),mandatory:true,expected:"pass"}))
  const spec = JSON.stringify({schema:'gentics.acceptance.v1',package:name,cases})
  const artifacts = [ref('results.log','verified')]
  const evidence = {package:name,acceptance_sha256:sha(spec),contract_sha256:sha('terms'),
    candidate:[{repository:name==='FG'?'Forgegentic':repository,revision:merge,artifacts}],
    cases:cases.map(c=>({...c,attempt:1,limitations:[],status:'PASS',expected:'pass',observed:'pass',runner:'ci',commands:['check'],elapsed_ms:1,artifacts})),
    operations:{walkthrough_minutes:10,candidate_install:'PASS',artifacts},regression:{status:'PASS',artifacts},
    supervision:{human_interventions:0,human_active_minutes:0,elapsed_minutes:1,model_cost:null,currency:null,unknowns:['cost']},
    environment:{runner:'ci',os:'linux',arch:'arm64',toolchain:'rust',started_utc:new Date().toISOString()}}
  for (const [file,data] of Object.entries({'evidence.json':JSON.stringify(evidence),'contract.md':'terms','acceptance.json':spec,'results.log':'verified'}))
    await writeFile(join(dir,file),data)
  return {id:await freeze(root,dir),spec:sha(spec),dir}
}
async function approve(root,id) {
  await recordDecision(root,id,'independent','Reviewer','APPROVED','Checked each case')
  await recordDecision(root,id,'owner','Owner','APPROVED','Walkthrough passed')
}
async function sdk(root) {
  const fg = await submit(root,'FG')
  await approve(root,fg.id)
  const {publicKey,privateKey} = generateKeyPairSync('ed25519')
  const key = publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')
  await writeFile(join(root,'acceptance','validator.pub'),key)
  const dir = await temp()
  const wasm = Buffer.from('0061736d0d000100000100','hex')
  const compatibility = JSON.stringify({status:'PASS',componentSignatures:'PASS',execution:'PASS',abi:'fastgentic:runtime/application@0.1.0',
    scope:'validator',invalidSignatureRejected:true,
    executions:['valid','missing','tampered'].map(name=>({name,execution:name,input:'{}',observed:{status:name==='valid'?'PASS':'FAIL'}})),
    inspection:{verified:true,manifest:{capability:'validator',contract:'forgegentic.validator@1',sha256:sha(wasm),abi:'fastgentic:runtime/application@0.1.0'}},forgegentic:version,sdk:sha(wasm),runtimeLock:sha(lock)})
  const q = {schema:'forgegentic.validator.v1',subject:fg.id,revision:merge,expires:Date.now()+60000,
    sdkVersion:'1',forgegentic:version,fastgentic:'0.5.4',runtimeLock:sha(lock),
    compatibility:ref('compatibility.json',compatibility),sdk:ref('validator.wasm',wasm)}
  const seal = async () => {
    const bytes = Buffer.from(JSON.stringify(q))
    await writeFile(join(dir,'qualification.json'),bytes)
    await writeFile(join(dir,'qualification.sig'),sign(null,bytes,privateKey).toString('hex'))
  }
  await writeFile(join(dir,'validator.wasm'),wasm)
  await writeFile(join(dir,'compatibility.json'),compatibility)
  await seal()
  return {dir,q,seal,pem:privateKey.export({type:'pkcs8',format:'pem'})}
}

test('decisions are distinct and immutable and evidence is rechecked after restart', async () => {
  const root = await temp()
  const {id,dir} = await submit(root,'R1')
  await expect(recordDecision(root,id,'owner','Owner','APPROVED','yes')).rejects.toThrow()
  await recordDecision(root,id,'independent','Reviewer','APPROVED','ok')
  await expect(recordDecision(root,id,'owner','Reviewer','APPROVED','ok')).rejects.toThrow()
  await recordDecision(root,id,'owner','Owner','APPROVED','ok')
  await expect(recordDecision(root,id,'owner','Owner','REJECTED','changed')).rejects.toThrow()
  await writeFile(join(dir,'results.log'),'modified')
  expect((await accepted(root,id)).reviews).toHaveLength(2)
  await writeFile(join(root,'acceptance','subjects',id,sha('verified')),'modified')
  await expect(accepted(root,id)).rejects.toThrow(/mismatch/)
  expect((await inventory(root))[0].error).toBeTruthy()
})
test('verified R1 merge, acceptance digest, owner and qualified SDK are all necessary', async () => {
  const root = await temp()
  const r1 = await submit(root,'R1')
  const check = (h=history(r1.spec))=>prerequisites(root,gate,h,version,lock)
  await expect(check()).rejects.toThrow(/R1.*SDK/)
  await approve(root,r1.id)
  await expect(check()).rejects.toThrow(/Validator SDK/)
  const {dir} = await sdk(root)
  await expect(qualify(root,dir,version,lock,async()=>{throw Error('Missing export')})).rejects.toThrow(/Missing export/)
  await expect(check()).rejects.toThrow(/SDK/)
  await qualify(root,dir,version,lock,async()=>{})
  const {acceptanceStatus}=await import('./studio-acceptance.mjs')
  const status=await acceptanceStatus(root,version,lock)
  expect(status.validator.trustedKey).toBe(true)
  expect(status.validator.qualifications[0].version).toBe('1')
  expect(await prerequisites(root,gate,undefined,version,lock,true)).toBeUndefined()
  const ready = await check()
  await expect(prerequisites(root,{...gate,previousDigest:sha('different')},history(r1.spec),version,lock)).rejects.toThrow(/R1 needs/)
  await expect(prerequisites(root,{...gate,previousDigest:sha('different')},history(r1.spec),version,lock,true)).rejects.toThrow(/R1 needs/)
  expect(ready.previous.subject).toBe(r1.id)
  expect(ready.validator.version).toBe('1')
  await expect(check(history('bad'))).rejects.toThrow(/R1 needs/)
  const stale = history(r1.spec)
  stale.evidence[0].merge = 'c'.repeat(40)
  await expect(check(stale)).rejects.toThrow(/R1 needs/)
  await writeFile(ready.validator.path,'modified')
  await expect(check()).rejects.toThrow(/SDK/)
})
test('wrong runtime, expiry and untrusted signatures fail closed', async () => {
  const root = await temp()
  const {dir,q,seal} = await sdk(root)
  await expect(qualify(root,dir,'1.0.4',lock)).rejects.toThrow(/Incompatible/)
  await expect(qualify(root,dir,version,Buffer.from('{"version":"0.5.3"}'))).rejects.toThrow(/Incompatible/)
  q.expires = 1
  await seal()
  await expect(qualify(root,dir,version,lock)).rejects.toThrow(/expired/)
  await writeFile(join(dir,'qualification.sig'),'0'.repeat(128))
  await expect(qualify(root,dir,version,lock)).rejects.toThrow(/signature/)
})
test('gates come from verified attachments only', async () => {
  const root = await temp()
  const {dir} = await submit(root,'R2')
  const path = join(dir,'acceptance.json')
  const data = await readFile(path)
  const manifest = join(dir,'manifest.json')
  const bytes = JSON.stringify([{name:'acceptance.json',approvedAt:1,path,size:data.length,sha256:sha(data),documents:[]}])
  await writeFile(manifest,bytes)
  expect((await packageGate({manifest,sha256:sha(bytes)})).name).toBe('R2')
  await writeFile(path,'{}')
  await expect(packageGate({manifest,sha256:sha(bytes)})).rejects.toThrow()
  expect(await packageGate([])).toBeUndefined()
})

test('legacy unrelated manifests remain usable but unapproved acceptance files cannot dispatch', async () => {
  const root = await temp()
  const manifest = join(root,'names.json')
  await writeFile(manifest,'["report.md"]')
  expect(await packageGate({manifest})).toBeUndefined()
  await expect(packageGate([{name:'acceptance.json'}])).rejects.toThrow(/Reattach/)
  await writeFile(manifest,'["Regentic-02-Regulatory-Intelligence.zip"]')
  await expect(packageGate({manifest})).rejects.toThrow(/Reattach/)
})

test('incomplete mandatory case outputs and substituted expectations are rejected', async () => {
  const root = await temp()
  const {dir} = await submit(root,'R1')
  const file = join(dir,'evidence.json')
  const evidence = JSON.parse(await readFile(file))
  for (const change of [{expected:'different'},{commands:[]},{attempt:0},{limitations:null},{status:'BLOCKED'}]) {
    const copy = structuredClone(evidence)
    Object.assign(copy.cases[0],change)
    await writeFile(file,JSON.stringify(copy))
    await expect(freeze(root,dir)).rejects.toThrow(/R1-A01/)
  }
  await writeFile(file,JSON.stringify({...evidence,environment:{}}))
  await expect(freeze(root,dir)).rejects.toThrow(/supervision/)
})

test.skipIf(process.platform === 'win32')('submission starts a read-only reviewer and cannot supply owner approval', async () => {
  const {execFile} = await import('node:child_process')
  const {promisify} = await import('node:util')
  const exec = promisify(execFile)
  const root = await temp()
  const {dir,id} = await submit(root,'R1')
  const file = join(dir,'evidence.json')
  const e = JSON.parse(await readFile(file))
  await writeFile(file,JSON.stringify({...e,review:{owner:{status:'APPROVED'}}}))
  await writeFile(join(root,'codex'),'#!'+process.execPath+'\n'+`
    const args=process.argv
    // A CLI reading piped input must see EOF before processing the prompt.
    if(require('node:fs').readFileSync(0,'utf8')!=='') process.exit(1)
    if (args[args.indexOf('--sandbox')+1]!=='read-only' || !args.includes('--ephemeral') ||
        !process.cwd().endsWith('${id}') || process.env.GH_TOKEN) process.exit(1)
    require('node:fs').writeFileSync(args[args.indexOf('--output-last-message')+1],
      JSON.stringify({status:'BLOCKED',rationale:'Test data only'}))
  `,{mode:0o700})
  const cli = join(import.meta.dirname,'studio-acceptance-cli.mjs')
  const env = {...process.env,PATH:root,GH_TOKEN:'do-not-forward'}
  const result = await exec(process.execPath,[cli,root,version,'review',dir],{env,timeout:10000})
  expect(JSON.parse(result.stdout)).toMatchObject({status:'BLOCKED',role:'independent',subject_sha256:id})
  expect((await inventory(root))[0].owner).toBe('PENDING')
  await expect(recordDecision(root,id,'owner','Owner','APPROVED','yes')).rejects.toThrow(/Independent/)
})

test('publisher packages only matching evidence and consumer detects changed bytes',async()=>{
  const {packageSDK} = await import('./studio-acceptance.mjs')
  const root = await temp()
  const {dir,q,pem} = await sdk(root)
  const output = join(root,'distribution')
  await writeFile(join(dir,'publisher.json'),JSON.stringify(q))
  await expect(packageSDK(root,dir,output,'wrong',lock,pem,async()=>{})).rejects.toThrow(/compatibility/)
  const id = await packageSDK(root,dir,output+'2',version,lock,pem,async()=>{})
  expect(await qualify(root,output+'2',version,lock,async()=>{})).toBe(id)
  await writeFile(join(output+'2','validator.wasm'),'invalid')
  await expect(qualify(root,output+'2',version,lock,async()=>{})).rejects.toThrow(/mismatch/)
})

test('merge backfill waits for real case evidence, reviews once and requires explicit owner decision',async()=>{
  const {mergeReviews} = await import('./studio-merge-review.mjs')
  const {cp} = await import('node:fs/promises')
  const root = await temp()
  const fixture = await submit(await temp(),'R1')
  const target = {repository:repo,ideaId:'r1',commit:'c'.repeat(40),base:'main',pr:repo+'/pull/11'}
  const record = {...target,status:'passed',acceptance:fixture.spec,
    checkResults:{code:'passed',functional:'passed',performance:'passed',security:'passed'}}
  let count=0
  const options = {collector:'',lookup:async()=>({merged:true,merge_commit_sha:merge,html_url:target.pr,
    head:{sha:target.commit},base:{ref:'main'}}),reviewer:async(root,id)=>{
      count++
      return recordDecision(root,id,'independent','Isolated reviewer','APPROVED','Checked files')
    }}
  const flow = mergeReviews(root,options)
  await flow.start(target,{...record,checkResults:{}})
  expect(flow.get(target)).toBeUndefined()
  const spec = await readFile(join(fixture.dir,'acceptance.json'))
  await flow.start(target,record,spec)
  const path = flow.get(target).message.split('evidence in ')[1]
  expect(count).toBe(0)
  await cp(fixture.dir,path,{recursive:true})
  const submission = join(path,'evidence.json')
  const sample = JSON.parse(await readFile(submission))
  const results = {...sample,repository:repo,revision:merge,cases:Object.fromEntries(sample.cases.map(c=>[c.id,c]))}
  await rm(submission)
  await writeFile(join(path,'results.json'),JSON.stringify(results))
  await flow.start(target,{...record,acceptance:'a'.repeat(64)})
  expect(count).toBe(0)
  await Promise.all([flow.start(target,record),flow.start(target,record)])
  const {id} = flow.get(target)
  expect(count).toBe(1)
  expect(JSON.parse(await readFile(submission)).candidate[0].artifacts[0].uri).toBe('verified-merge.json')
  expect(flow.get(target).owner).toBeUndefined()
  const data={subject:id,status:'APPROVED',rationale:'Walkthrough complete'}
  await expect(flow.decide(target,{...data,subject:'other'})).rejects.toThrow()
  await flow.decide(target,data)
  await expect(flow.decide(target,data)).rejects.toThrow()
  const restart=mergeReviews(root,options)
  await restart.start(target,record)
  expect(restart.get(target).owner).toBe('APPROVED')
  expect(count).toBe(1)
})

test('R2 preflight survives refresh without checkout or worker dispatch', async()=>{
  const {studioCandidates,candidateFingerprint}=await import('./studio-candidate.mjs')
  const {saveFiles,sourcePin}=await import('./studio-files.mjs')
  const {acceptanceStatus}=await import('./studio-acceptance.mjs')
  const root=await temp()
  const product={repository:repo,id:'project'}
  const idea={id:'next',title:'Next',description:'Regulatory intelligence'}
  const spec=JSON.stringify({schema:'gentics.acceptance.v1',package:'R2'})
  await saveFiles(root,idea,product,[{name:'acceptance.json',data:Buffer.from(spec).toString('base64')}],10000)
  idea.prototype={digest:'test',sourcePin:sourcePin(idea),decision:{status:'approved'}}
  let setups=0
  const controller=()=>studioCandidates(root,'missing-engine','{}',{handle:async()=>{setups++},approved:async()=>({})},async()=>{setups++})
  const old=process.env.FORGEGENTIC_ENGINE_VERSION
  process.env.FORGEGENTIC_ENGINE_VERSION=version
  try {
    const request={scope:['./'],prototypeFingerprint:candidateFingerprint(product,idea)}
    await expect(controller().handle('candidate-start',product,idea,request)).rejects.toThrow(/R2 blocked.*R1.*publisher key.*acceptance status/)
    expect(setups).toBe(0)
    const latest=await controller().handle('candidate-status',product,idea,{})
    await expect(controller().handle('candidate-review',product,idea,{})).rejects.toThrow('locally authorized')
    expect(latest.failure).toMatch(/R2 blocked.*Work → Review/)
    const {mkdir}=await import('node:fs/promises')
    const dir=join(root,'acceptance','merges',sha('merge'))
    await mkdir(join(dir,'observations'),{recursive:true})
    await mkdir(join(dir,'bundle'))
    const mergeRequest={repository:repo,revision:merge,pr:repo+'/pull/11'}
    await writeFile(join(dir,'merge.json'),JSON.stringify(mergeRequest))
    await writeFile(join(dir,'checklist.json'),JSON.stringify({package:'R1'}))
    for(const probe of ['FAIL','PASS']){
      const bytes=JSON.stringify({request:mergeRequest,cases:[{id:'R1-A04',probe}],regression:[]})
      await writeFile(join(dir,'observations',sha(bytes)+'.json'),bytes)
      await writeFile(join(dir,'observations','latest'),sha(bytes))
      const updated=await controller().handle('candidate-status',product,idea,{})
      if(probe==='FAIL') expect(updated.failure).toContain('failed R1-A04')
      else {
        expect(updated.failure).not.toContain('failed R1-A04')
        expect(updated.failure).toContain('Review bundle still needs contract.md and results.json or evidence.json')
      }
    }
    const status=await acceptanceStatus(root,version,lock)
    expect(status.validator).toEqual({trustedKey:false,qualifications:[]})
    const {readdir}=await import('node:fs/promises')
    expect((await readdir(join(root,'candidates'),{recursive:true})).some(f=>f.endsWith('source')||f.endsWith('plan.json'))).toBe(false)
  } finally {
    if(old===undefined) delete process.env.FORGEGENTIC_ENGINE_VERSION
    else process.env.FORGEGENTIC_ENGINE_VERSION=old
  }
})

test('R1 case probes remain diagnostic and reject missing cases and wrong regression order',async()=>{
  const {parseRun}=await import('./studio-r1-runner.mjs')
  const spec={cases:Array.from({length:7},(_,i)=>({id:'R1-A0'+(i+1),mandatory:true,expected:'verified'}))}
  const rows=spec.cases.map((_,i)=>({id:i+1,observed:'checked',elapsed_ms:1,ok:i!==3}))
  const lines=['code','functional','security','performance'].map(s=>s+' PASS '+sha(s)+' 5')
  const run=()=>parseRun([sha('binary'),JSON.stringify(rows),...lines].join('\n'),spec)
  expect(run().cases.map(x=>x.status)).toEqual(['BLOCKED','BLOCKED','BLOCKED','FAIL','BLOCKED','BLOCKED','BLOCKED'])
  lines[0]='code PASS '+sha('code')+' 4 '+Buffer.from('code').toString('base64')
  expect(run().regression[0].log).toBe('Y29kZQ==')
  lines[0]=lines[0].replace('Y29kZQ==','YmFk')
  expect(run).toThrow(/log mismatch/)
  lines.reverse()
  expect(run).toThrow(/regression/)
  lines.reverse()
  rows.pop()
  expect(run).toThrow(/Incomplete/)
})

test('verified observations prevent a failed merge from being selected despite existing decisions',async()=>{
  const {mkdir}=await import('node:fs/promises')
  const {observations}=await import('./studio-r1-runner.mjs')
  const {acceptanceStatus}=await import('./studio-acceptance.mjs')
  const root=await temp()
  const r1=await submit(root,'R1')
  await approve(root,r1.id)
  const {dir}=await sdk(root)
  await qualify(root,dir,version,lock,async()=>{})
  const folder=join(root,'acceptance','merges',sha('merged'))
  const request={repository:repo,revision:merge,acceptance_sha256:r1.spec,pr:repo+'/pull/11'}
  const blob=JSON.stringify({request,cases:[{id:'R1-A01',probe:'FAIL',observed:'No preview'}],regression:[]})
  await mkdir(join(folder,'observations'),{recursive:true})
  await mkdir(join(folder,'bundle'))
  await writeFile(join(folder,'merge.json'),JSON.stringify(request))
  await writeFile(join(folder,'checklist.json'),JSON.stringify({package:'R1'}))
  await writeFile(join(folder,'observations',sha(blob)+'.json'),blob)
  await writeFile(join(folder,'observations','latest'),sha(blob))
  const state=await acceptanceStatus(root,version,lock)
  expect(state.merges[0].observations.probes[0].probe).toBe('FAIL')
  await expect(prerequisites(root,gate,history(r1.spec),version,lock)).rejects.toThrow(/R1 needs/)
  await expect(observations(folder,{...request,revision:'changed'})).rejects.toThrow(/no longer match/)
  await writeFile(join(folder,'observations',sha(blob)+'.json'),'{}')
  await expect(observations(folder,request)).rejects.toThrow(/no longer match/)
  await expect(prerequisites(root,gate,history(r1.spec),version,lock)).rejects.toThrow(/R1 needs/)
})

test('R1 runner rejects unpinned images and SDK preparation requires accepted FG history',async()=>{
  const {collectR1}=await import('./studio-r1-runner.mjs')
  const {prepareSDK}=await import('./studio-sdk-probe.mjs')
  const root=await temp()
  await expect(collectR1(root,root,'latest')).rejects.toThrow(/immutable Docker/)
  await expect(prepareSDK(root,version,root,root,root)).rejects.toThrow(/ENOENT/)
})

test.each(['scope','contract','capability','signature','negative'])('reject incomplete validator evidence for %s',async field=>{
  const root=await temp()
  const {dir,q,seal}=await sdk(root)
  const file=join(dir,'compatibility.json')
  const report=JSON.parse(await readFile(file))
  if(field==='scope') delete report.scope
  else if(field==='signature') report.invalidSignatureRejected=false
  else if(field==='negative') report.executions[2].observed.status='PASS'
  else report.inspection.manifest[field]='unrelated'
  const bytes=JSON.stringify(report)
  q.compatibility=ref('compatibility.json',bytes)
  await writeFile(file,bytes)
  await seal()
  await expect(qualify(root,dir,version,lock,async()=>{})).rejects.toThrow(/Incomplete validator/)
})

test('publisher cannot elevate the FG plan checker to solution validator by signing it',async()=>{
  const root=await temp()
  const {dir,q,seal}=await sdk(root)
  const file=join(dir,'compatibility.json')
  const report=JSON.parse(await readFile(file))
  report.inspection.manifest.contract='forgegentic.checker@1'
  const bytes=JSON.stringify(report)
  q.compatibility=ref('compatibility.json',bytes)
  await writeFile(file,bytes)
  await seal()
  await expect(qualify(root,dir,version,lock,async()=>{})).rejects.toThrow(/Plan checker/)
})

test('solution validator compatibility requires independent negative cases',async()=>{
  const {validatorCases}=await import('./studio-sdk-probe.mjs')
  const row=(name,status)=>({input:{name},expected:{status}})
  const profile={sdkVersion:'1',valid:row('valid','PASS'),missing:row('missing','FAIL'),tampered:row('tampered','FAIL')}
  expect(validatorCases(profile).map(c=>c.name)).toEqual(['valid','missing','tampered'])
  profile.tampered.expected.status='PASS'
  expect(()=>validatorCases(profile)).toThrow(/negative/)
})

test('repair pins verified failures, denies stale or replayed observations and carries the original image',async()=>{
  const {mergeReviews,repairFromReport}=await import('./studio-merge-review.mjs')
  const {mkdir}=await import('node:fs/promises')
  const root=await temp()
  const fixture=await submit(await temp(),'R1')
  const spec=await readFile(join(fixture.dir,'acceptance.json'))
  const target={repository:repo,ideaId:'r1',commit:'c'.repeat(40),base:'main',pr:repo+'/pull/11'}
  const record={...target,status:'passed',acceptance:fixture.spec,checkResults:{code:'passed',functional:'passed',performance:'passed',security:'passed'}}
  const pull={merged:true,merge_commit_sha:merge,html_url:target.pr,head:{sha:target.commit},base:{ref:'main'}}
  const flow=mergeReviews(root,{collector:'',lookup:async()=>pull})
  await flow.start(target,record,spec)
  const dir=join(flow.get(target).message.split('evidence in ')[1],'..')
  const request=JSON.parse(await readFile(join(dir,'merge.json')))
  const image='sha256:'+sha('image')
  const cases=[{id:'R1-A04',probe:'FAIL',observed:'exclusion refused',expected:'record exclusion'},
    {id:'R1-A05',probe:'PASS',observed:'passed'}]
  const blob=JSON.stringify({request,image,cases,regression:[]})
  await mkdir(join(dir,'observations'))
  await writeFile(join(dir,'observations',sha(blob)+'.json'),blob)
  await writeFile(join(dir,'observations','latest'),sha(blob))
  await flow.start(target,record,spec)
  expect(flow.get(target).repair).toBe(sha(blob))
  await expect(flow.repair(target,'stale')).rejects.toThrow(/Refresh/)
  const repair=await flow.repair(target,sha(blob))
  expect(repair.failures.map(row=>row.id)).toEqual(['R1-A04'])
  expect(repair).toMatchObject({image,acceptance:fixture.spec,merge,pr:target.pr})
  expect(()=>repairFromReport({cases:[],regression:[]})).toThrow(/No failed checks/)
  pull.merge_commit_sha='d'.repeat(40)
  await expect(flow.repair(target,sha(blob))).rejects.toThrow(/changed/)
  pull.merge_commit_sha=merge
  let checkedImage
  const refresh=mergeReviews(root,{lookup:async()=>pull,collector:'configured',runProbes:async(_,checkout,pin)=>{
    checkedImage=pin
    return {cases:cases.map(c=>({...c,probe:'PASS'})),regression:[]}
  }})
  await writeFile(join(dir,'bundle','results.json'),JSON.stringify({...request,cases:{}}))
  await refresh.start(target,record,spec)
  expect(checkedImage).toBeUndefined()
  await refresh.start(target,record,spec,true)
  expect(checkedImage).toBe(image)
  expect(refresh.get(target).repair).toBeUndefined()
  expect(refresh.get(target).message).toMatch(/Missing result/)
  await writeFile(join(dir,'observations',sha(blob)+'.json'),'{}')
  await expect(flow.repair(target,sha(blob))).rejects.toThrow(/no longer match/)
})

test('inventory uses its own criteria, collector failures and owner rejection for repair',async()=>{
  const {mergeReviews}=await import('./studio-merge-review.mjs')
  const {cp}=await import('node:fs/promises')
  const root=await temp()
  const repository='https://github.com/example/warehouse'
  const fixture=await submit(await temp(),'inventory',['receive','ship'].map(id=>({id,mandatory:true,expected:'pass'})),repository)
  const target={repository,ideaId:'stock',commit:'d'.repeat(40),base:'main',pr:repository+'/pull/42'}
  const record={...target,status:'passed',acceptance:fixture.spec,
    checkResults:{code:'passed',functional:'passed',performance:'passed',security:'passed'}}
  const flow=mergeReviews(root,{collector:'',lookup:async()=>({merged:true,merge_commit_sha:merge,
    html_url:target.pr,head:{sha:target.commit},base:{ref:'main'}}),
    reviewer:(root,id)=>recordDecision(root,id,'independent','Reviewer','APPROVED','Checked files')})
  await flow.start(target,record,await readFile(join(fixture.dir,'acceptance.json')))
  const bundle=flow.get(target).message.split('evidence in ')[1]
  const cases={receive:{expected:'pass',status:'PASS'},ship:{expected:'pass',status:'FAIL',observed:'wrong balance'}}
  const file=join(bundle,'results.json')
  await writeFile(file,JSON.stringify({repository,revision:merge,acceptance_sha256:fixture.spec,cases}))
  await flow.start(target,record)
  const failed=flow.get(target).repair
  const {bindContract}=await import('./studio-acceptance.mjs')
  const key=sha(JSON.stringify([repository,target.ideaId,target.commit,target.pr]))
  await bindContract(root,key,join(fixture.dir,'contract.md'),sha('terms'))
  expect(await flow.repair(target,failed)).toMatchObject({contract:sha('terms'),sourceMerge:key})
  const blocked={project:{repository}}
  await expect(prerequisites(root,{name:'shipping',previous:'inventory'},blocked,version,lock,true)).rejects.toThrow(/failed ship/)
  expect((await flow.repair(target,failed)).failures.map(c=>c.id)).toEqual(['ship'])
  await rm(file)
  await expect(flow.repair(target,failed)).rejects.toThrow(/changed/)
  await cp(fixture.dir,bundle,{recursive:true})
  await flow.start(target,record)
  const {id}=flow.get(target)
  await flow.decide(target,{subject:id,status:'REJECTED',rationale:'Broken walkthrough'})
  expect((await flow.repair(target,id)).failures[0].observed).toBe('Broken walkthrough')
  await expect(prerequisites(root,{name:'shipping',previous:'inventory'},history(fixture.spec),version,lock,true)).rejects.toThrow(/inventory needs/)
})

test('release SDK verifies before pinning and preserves custom trust and FG decisions',async()=>{
  const {installReleaseSDK,runtimeLock}=await import('./studio-acceptance.mjs')
  const {cp}=await import('node:fs/promises')
  const root=await temp(),dir=await temp()
  await cp(new URL('../../deploy/local/validator/',import.meta.url),dir,{recursive:true})
  const version=JSON.parse(await readFile(join(dir,'qualification.json'))).forgegentic
  const lock=await runtimeLock()
  const pin=join(root,'acceptance','validator.pub')
  const install=()=>installReleaseSDK(root,version,lock,dir)
  await expect(installReleaseSDK(root,'wrong',lock,dir)).rejects.toThrow(/Incompatible/)
  const path=join(dir,'validator.wasm')
  const original=await readFile(path)
  await writeFile(path,'corrupt')
  await expect(install()).rejects.toThrow(/mismatch/)
  await expect(readFile(pin)).rejects.toMatchObject({code:'ENOENT'})
  await writeFile(path,original)
  expect(await install()).toMatch(/Awaiting matching FG/)
  expect(await readFile(pin,'utf8')).toMatch(/^[a-f0-9]{64}$/)
  expect(await inventory(root)).toEqual([])
  await writeFile(pin,'a'.repeat(64))
  expect(await install()).toBe('custom publisher')
  expect(await readFile(pin,'utf8')).toBe('a'.repeat(64))
})

test('bind an exact approved contract once without granting owner acceptance',async()=>{
  const {bindContract}=await import('./studio-acceptance.mjs')
  const {mkdir}=await import('node:fs/promises')
  const root=await temp(),id=sha('merge')
  const dir=join(root,'acceptance','merges',id)
  await mkdir(join(dir,'bundle'),{recursive:true})
  await writeFile(join(dir,'merge.json'),JSON.stringify({revision:merge,acceptance_sha256:sha('spec')}))
  await writeFile(join(dir,'bundle','acceptance.json'),'spec')
  const path=join(root,'terms')
  await writeFile(path,'terms')
  await expect(bindContract(root,id,path,sha('wrong'))).rejects.toThrow(/digest/)
  expect((await bindContract(root,id,path,sha('terms'))).revision).toBe(merge)
  await writeFile(path,'change')
  await expect(bindContract(root,id,path,sha('change'))).rejects.toThrow()
  expect(await inventory(root)).toEqual([])
})

test('updater checks local job markers even when remote history is inaccessible',async()=>{
  const {studioCandidates}=await import('./studio-candidate.mjs')
  const {mkdir}=await import('node:fs/promises')
  const root=await temp()
  const dir=join(root,'candidates','unknown','attempt-2')
  await mkdir(dir,{recursive:true})
  await writeFile(join(dir,'active'),'')
  const service=studioCandidates(root,'missing-engine','{}')
  expect((await service.inspectJobs()).jobs).toHaveLength(1)
  await writeFile(join(dir,'independent-job'),'1')
  expect((await service.inspectJobs()).continuing).toHaveLength(1)
  await rm(join(dir,'active'))
  expect(await service.inspectJobs()).toEqual({jobs:[],continuing:[]})
})

test('a verified repair replaces only its own stale findings in preflight messages', async()=>{
  const {mkdir}=await import('node:fs/promises')
  const root=await temp(), acceptance=sha('controls')
  const reports=[]
  for (const n of [1,2,3]) {
    const id=sha('merge'+n), dir=join(root,'acceptance','merges',id)
    const request={repository:repo,revision:sha('revision'+n),verified:sha('candidate'+n),pr:repo+'/pull/'+n,acceptance_sha256:acceptance}
    reports.push({id,...request})
    await mkdir(join(dir,'observations'),{recursive:true})
    await mkdir(join(dir,'bundle'))
    await writeFile(join(dir,'merge.json'),JSON.stringify(request))
    await writeFile(join(dir,'checklist.json'),JSON.stringify({package:'controls'}))
    const bytes=JSON.stringify({request,cases:[{id:'case-'+n,probe:'FAIL'}],regression:[]})
    await writeFile(join(dir,'observations',sha(bytes)+'.json'),bytes)
    await writeFile(join(dir,'observations','latest'),sha(bytes))
  }
  const dir=join(root,'candidates',sha('candidate'))
  const check=()=>prerequisites(root,{name:'followup',previous:'controls'},{project:{repository:repo}},version,lock,true)
  for(const [i,source] of reports.slice(0,2).entries()){
    const attempt=join(dir,'attempt-'+(i+1))
    await mkdir(attempt,{recursive:true})
    await writeFile(join(attempt,'acceptance-repair.json'),JSON.stringify({
      sourceMerge:source.id,pr:source.pr,merge:source.revision,acceptance}))
  }
  await writeFile(join(dir,'attempt-2','active'),'1')
  const publish=headRefOid=>writeFile(join(dir,'attempt-1','publication.json'),JSON.stringify({url:reports[1].pr,headRefOid}))
  await publish(sha('other'))
  await expect(check()).rejects.toThrow(/failed case-1/)
  await publish(reports[1].verified)
  const message=await check().catch(e=>e.message)
  expect(message).not.toContain('case-1')
  expect(message).toContain('repair in progress for case-2')
  expect(message).toContain('failed case-3')
  expect(message).toContain('blocked before worker dispatch')
  expect((await (await import('./studio-acceptance.mjs')).acceptanceStatus(root,version,lock)).merges).toHaveLength(3)
})

test('approved packages resolve one target regardless of order and capture only that specification', async()=>{
  const root=await temp()
  async function entry(name,previous,extra={}) {
    const data=JSON.stringify({schema:'gentics.acceptance.v1',package:name,previous,cases:[{id:'case',mandatory:true}],...extra})
    const path=join(root,sha(data))
    await writeFile(path,data)
    return {name:'acceptance.json',approvedAt:1,path,size:data.length,sha256:sha(data),documents:[]}
  }
  async function select(entries,capture) {
    const bytes=JSON.stringify(entries),manifest=join(root,'manifest.json')
    await writeFile(manifest,bytes)
    return packageGate({manifest,sha256:sha(bytes)},capture)
  }
  const first=await entry('R1'), second=await entry('R2')
  for (const inputs of [[first,second],[second,first,second]]) {
    const captured=[]
    expect(await select(inputs,b=>captured.push(sha(b)))).toEqual({name:'R2',digest:second.sha256,previousDigest:first.sha256})
    expect(captured).toEqual([second.sha256])
  }
  const base=await entry('base'), mid=await entry('review','base'), top=await entry('deliver','review')
  expect(await select([mid,top,base])).toMatchObject({name:'deliver',previousDigest:mid.sha256})
  await expect(select([base,mid,await entry('other','base')])).rejects.toThrow(/one target/)
  await expect(select([first,await entry('R1',undefined,{revision:2})])).rejects.toThrow(/Conflicting/)
  await expect(select([await entry('a','b'),await entry('b','a'),top])).rejects.toThrow(/one target/)
  await writeFile(first.path,'{}')
  await expect(select([second,first])).rejects.toThrow()
})

test('recollects blocked evidence on the same verified merge and preserves decisions across restart',async()=>{
  const {mergeReviews}=await import('./studio-merge-review.mjs')
  const {recoverEvidence}=await import('./studio-evidence-worker.mjs')
  const {bindContract}=await import('./studio-acceptance.mjs')
  const {cp}=await import('node:fs/promises')
  const root=await temp()
  const fixture=await submit(await temp(),'Inventory',[{id:'count',mandatory:true,expected:'pass'}])
  const target={repository:repo,ideaId:'stock',commit:'e'.repeat(40),base:'main',pr:repo+'/pull/7'}
  const record={...target,status:'passed',acceptance:fixture.spec,
    checkResults:{code:'passed',functional:'passed',performance:'passed',security:'passed'}}
  const lookup=async()=>({merged:true,merge_commit_sha:merge,html_url:target.pr,head:{sha:target.commit},base:{ref:'main'}})
  const spec=await readFile(join(fixture.dir,'acceptance.json'))
  const setup=mergeReviews(root,{collector:'',lookup})
  await setup.start(target,record,spec)
  const path=setup.get(target).message.split('evidence in ')[1]
  await cp(fixture.dir,path,{recursive:true})
  await bindContract(root,path.split('/').at(-2),join(path,'contract.md'),sha('terms'))
  const ids=[]
  let rounds=0
  const options={engine:'test',lookup,reviewer:async(root,id)=>{
    ids.push(id)
    return recordDecision(root,id,'independent','Reviewer',ids.length===1?'BLOCKED':'APPROVED','Install receipt')
  },recover:opts=>recoverEvidence({...opts,receipts:async(_,put)=>put('test.log',Buffer.from('actual test fixture')),
    assessor:async cwd=>{
      rounds++
      const prior=JSON.parse(await readFile(join(cwd,'prior.json')))
      expect(prior.decision.status).toBe('BLOCKED')
      const e=prior.subject
      for(const item of [...e.cases,e.operations,e.regression]) item.artifacts=['test.log']
      return {...e,cases:{count:e.cases[0]}}
    }})}
  const flow=mergeReviews(root,options)
  await flow.start(target,record,spec)
  expect(flow.get(target)).toMatchObject({independent:'APPROVED',message:'Owner walkthrough required'})
  expect(new Set(ids).size).toBe(2)
  await expect(accepted(root,ids[1])).rejects.toThrow()
  const next=mergeReviews(root,options)
  await next.start(target,record,spec)
  expect(next.get(target).id).toBe(ids[1])
  expect(rounds).toBe(1)
  expect(JSON.parse(await readFile(join(root,'acceptance','subjects',ids[0],'independent.json'))).status).toBe('BLOCKED')
  await next.decide(target,{subject:ids[1],status:'APPROVED',rationale:'Test walkthrough'})
  await accepted(root,ids[1])
})

test('a missing installation stays blocked, retries explicitly and never fabricates a review',async()=>{
  const {mergeReviews}=await import('./studio-merge-review.mjs')
  const {bindContract}=await import('./studio-acceptance.mjs')
  const root=await temp()
  const fixture=await submit(await temp(),'Warehouse',[{id:'count',mandatory:true,expected:'pass'}])
  const target={repository:repo,ideaId:'stock',commit:'e'.repeat(40),base:'main',pr:repo+'/pull/7'}
  const record={...target,status:'passed',acceptance:fixture.spec,
    checkResults:{code:'passed',functional:'passed',performance:'passed',security:'passed'}}
  const lookup=async()=>({merged:true,merge_commit_sha:merge,html_url:target.pr,head:{sha:target.commit},base:{ref:'main'}})
  const spec=await readFile(join(fixture.dir,'acceptance.json'))
  const setup=mergeReviews(root,{collector:'',lookup})
  await setup.start(target,record,spec)
  const path=setup.get(target).message.split('evidence in ')[1]
  await bindContract(root,path.split('/').at(-2),join(fixture.dir,'contract.md'),sha('terms'))
  let attempts=0
  const options={engine:'test',lookup,recover:async()=>{ attempts++;return {blocked:'Missing native installation'} }}
  for(const refresh of [false,false,true]){
    const flow=mergeReviews(root,options)
    await flow.start(target,record,spec,refresh)
    expect(flow.get(target).message).toMatch(/Missing native installation/)
    expect(flow.get(target).repair).toBeUndefined()
  }
  expect(attempts).toBe(2)
  expect(await inventory(root)).toEqual([])
})
