import {createHash, generateKeyPairSync, sign, verify} from 'node:crypto'
import {mkdtempSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFile} from 'node:child_process'
import assert from 'node:assert/strict'
const [host,work,fixture]=process.argv.slice(2).map(p=>resolve(p))
const hash=b=>createHash('sha256').update(b).digest('hex')
const read=f=>readFileSync(join(fixture,f))
const hostHash=hash(readFileSync(host))
assert.equal(hostHash,'c473f34a829a08588440d7ab7c2759bcb03ab315d5b7ac111d4afb76228a865e')
const {publicKey,privateKey}=generateKeyPairSync('ed25519')
const key=publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')
import {promisify} from 'node:util'
async function check(test){
 const cwd=mkdtempSync(join(tmpdir(),'fg-document-'))
 const save=(name,b)=>writeFileSync(join(cwd,name),b)
 const profile=JSON.parse(read('review-deployment.json'))
 if(test==='blocked')profile.identities.planner.scopes.push('cancel:reviewer')
 const state=join(cwd,"state")
 mkdirSync(state)
 mkdirSync(join(cwd,'plan'))
 profile.routes['execution-store'].files[0].path=state
 profile.trust_roots.development.public_key=key
 const appDir=join(work,'document','app')
 const app=readFileSync(join(appDir,'application.wasm'))
 const inspection=JSON.parse(readFileSync(join(appDir,'inspect.json')))
 assert.ok(inspection.verified && inspection.manifest.sha256===hash(app))
 const grants=['fs:plan']
 if(test!=='no-scope')profile.identities.planner.scopes.push(...grants)
 profile.routes.checker.files=['plan'].map(name=>({scope:'fs:'+name,path:join(cwd,name),guest_path:'/'+name,read_only:true}))
 const input=read(test==='blocked'?'blocked.json':'missing.json')
 save('plan/plan.json',input)
 save('application.wasm',app)
 save('infrastructure.wasm',read('infrastructure.wasm'))
 save('missing.json',input)
 save('profile.json',JSON.stringify(profile))
 for(const [role,route] of Object.entries(profile.routes)){
  const signed=JSON.parse(read(route.release))
  const m=JSON.parse(signed.manifest)
  if(role==='reviewer'||role==='checker')m.max_grants.push(...grants)
  m.sha256=hash(readFileSync(join(cwd,route.component)))
  signed.manifest=JSON.stringify(m)
  const bytes=Buffer.from(signed.manifest)
  const sig=sign(null,bytes,privateKey)
  assert.ok(verify(null,bytes,publicKey,sig))
  signed.signature=sig.toString('hex')
  save(route.release,JSON.stringify(signed))
 }
 const step=async(op,...args)=>{
  const start=performance.now()
  const {stdout}=await promisify(execFile)(host,[op,'profile.json','planner',...args],{cwd,env:{PATH:'/usr/bin:/bin'},timeout:60000})
  const end=performance.now(), result=JSON.parse(stdout)
  console.log(JSON.stringify({test,op,start,end,result}))
  return {start,end,result}
 }
 const first=await step('run','reviewer','forgegentic.reviewer@1','missing.json')
 const id=first.result.execution
 assert.match(id,/^[a-zA-Z0-9-]+$/)
 let curr=first
 for(const stage of ['parsed','checked']){
  const cancel=stage==='checked'&&test==='blocked'
  assert.equal(curr.result.status,cancel?'waiting':'runnable')
  assert.equal(curr.result.output_json,null)
  const {stdout}=await promisify(execFile)('sqlite3',['-readonly',join(state,'executions.sqlite'),"select json_extract(record,'$.checkpoint_hex') from executions where id='"+id+"'"])
  const checkpoint=Buffer.from(stdout.trim(),'hex').toString()
  assert.equal(checkpoint,stage+':'+hash(input))
  console.log(JSON.stringify({test,id,checkpoint,at:performance.now()}))
  if(stage==='checked'&&test==='changed')save('plan/plan.json','{"controls":[]}')
  const next=cancel?await step('cancel',id,String(curr.result.revision)):await step('resume',id)
  assert.equal(next.result.execution,id)
  assert.ok(next.result.revision>curr.result.revision)
  curr=next
  if(test==='no-scope')break
 }
 const r=curr.result
 if(test==='missing'){
  assert.equal(r.status,'completed')
  assert.deepEqual(JSON.parse(r.output_json),{control:'independent-review',plan_sha256:hash(input),present:false,recommendation:'add'})
 }else{
  assert.equal(r.output_json,null)
  if(test==='blocked'){
   assert.equal(r.status,'cancelled')
   assert.ok(curr.end-curr.start<=10000)
  }else{
   assert.equal(r.status,'failed')
   assert.equal(r.failure,test==='changed'?'conflict':'denied')
  }
 }
 return first
}
const [a,b]=await Promise.all(['missing','blocked'].map(check))
assert.ok(Math.max(a.start,b.start)<Math.min(a.end,b.end))
assert.notEqual(a.result.execution,b.result.execution)
await check('changed')
await check('no-scope')
assert.equal(hash(readFileSync(host)),hostHash)
console.log(JSON.stringify({hostHash,app:hash(readFileSync(join(work,'document/app/application.wasm'))),status:'PASS'}))
