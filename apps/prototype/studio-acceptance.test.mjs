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
async function submit(root,name) {
  const dir = await temp()
  const cases = Array.from({length:name==='FG'?9:7},(_,i)=>({id:name+'-A0'+(i+1),mandatory:true,expected:"pass"}))
  const spec = JSON.stringify({schema:'gentics.acceptance.v1',package:name,cases})
  const artifacts = [ref('results.log','verified')]
  const evidence = {package:name,acceptance_sha256:sha(spec),contract_sha256:sha('terms'),
    candidate:[{repository:name==='FG'?'Forgegentic':repo,revision:merge,artifacts}],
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
    inspection:{verified:true,manifest:{sha256:sha(wasm),abi:'fastgentic:runtime/application@0.1.0'}},forgegentic:version,sdk:sha(wasm),runtimeLock:sha(lock)})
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
  return {dir,q,seal}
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
  await expect(check()).rejects.toThrow(/validator SDK/)
  const {dir} = await sdk(root)
  await expect(qualify(root,dir,version,lock,async()=>{throw Error('Missing export')})).rejects.toThrow(/Missing export/)
  await expect(check()).rejects.toThrow(/SDK/)
  await qualify(root,dir,version,lock,async()=>{})
  const ready = await check()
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
    if (args[args.indexOf('--sandbox')+1]!=='read-only' || !args.includes('--ephemeral') ||
        !process.cwd().endsWith('${id}') || process.env.GH_TOKEN) process.exit(1)
    require('node:fs').writeFileSync(args[args.indexOf('--output-last-message')+1],
      JSON.stringify({status:'BLOCKED',rationale:'Test data only'}))
  `,{mode:0o700})
  const cli = join(import.meta.dirname,'studio-acceptance-cli.mjs')
  const env = {...process.env,PATH:root,GH_TOKEN:'do-not-forward'}
  const result = await exec(process.execPath,[cli,root,version,'review',dir],{env})
  expect(JSON.parse(result.stdout)).toMatchObject({status:'BLOCKED',role:'independent',subject_sha256:id})
  expect((await inventory(root))[0].owner).toBe('PENDING')
  await expect(recordDecision(root,id,'owner','Owner','APPROVED','yes')).rejects.toThrow(/Independent/)
})
