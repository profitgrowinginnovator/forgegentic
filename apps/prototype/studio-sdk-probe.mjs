// Compatibility probe for the accepted FG checker. The ephemeral deployment key
// is scoped to this temporary host and is never installed as a publisher key.
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { accepted, inspectComponent, runtimeLock } from './studio-acceptance.mjs'

const sha=b=>createHash('sha256').update(b).digest('hex')
const run=promisify(execFile)
const pins={
  'checker/application.wasm':'b2ce3c286dc7caffe3e3d3971e248d0accffcd2c6902d0c3ef35bee7a8447823',
  'checker/inspect.json':'3514f843c64045ff05781e64689e576441d80f6f85028b80c56adddf5f69d5ff',
  'combined/infrastructure.wasm':'e2559235dce55fc6624b4e28dfd844ac6bb4ad938abbd322c025b6be63b2b403',
  'combined/review-deployment.json':'237043034cbaaaa4f53372ec53ad4d1b7c1b1370e357b2662ac0e14f5791827d'
}
const subject='4cbd695fb5afe91b906b0ef11b6c94b54bba2a0ab76b1be9a8c802f1357b1a36'
const revision='58dd4728593b66fae2d3bce53c960d378389922eaade95a677639ed67478e918'

export function validatorCases(profile) {
  assert(typeof profile.sdkVersion==='string' && profile.sdkVersion.trim(),'Missing SDK version')
  return ['valid','missing','tampered'].map(name=>{
    const row=profile[name]
    assert(row?.input && typeof row.input==='object' && row.expected?.status===(name==='valid'?'PASS':'FAIL'),
      'Require a positive and two negative validator oracles')
    return {name,input:JSON.stringify(row.input),expected:row.expected}
  })
}

export async function prepareSDK(root,version,components,host,output) {
  const {e}=await accepted(root,subject)
  const lock=await runtimeLock()
  const runtime=JSON.parse(lock)
  assert(e.package==='FG' && e.candidate.some(c=>c.revision===revision) && e.candidate.some(c=>c.revision===runtime.commit))
  host=resolve(host)
  const hostDigest=sha(await readFile(host))
  assert.equal(hostDigest,runtime.sha256['fastgentic-host'],'Use the qualified Fastgentic host')
  const profile=await readFile(join(components,'validator','probes.json'),'utf8').then(JSON.parse).catch(error=>{
    if(error.code!=='ENOENT') throw error
  })
  const roleName=profile?'validator':'checker'
  const contract=profile?'forgegentic.validator@1':'forgegentic.checker@1'
  const inputs={}
  for (const [file,pin] of Object.entries(pins)) {
    if (profile && file.startsWith('checker/')) continue
    inputs[file]=await readFile(join(components,file))
    assert.equal(sha(inputs[file]),pin,'Unexpected FG component input '+file)
  }
  const cwd=await mkdtemp(join(tmpdir(),'fg-compat-'))
  const save=(file,data)=>writeFile(join(cwd,file),data,{mode:0o600})
  try {
    const inspection=JSON.parse(profile ? await readFile(join(components,'validator','inspect.json')) : inputs['checker/inspect.json'])
    const app=profile ? await readFile(join(components,'validator','application.wasm')) : inputs['checker/application.wasm']
    assert(inspection.manifest.capability===roleName && inspection.manifest.contract===contract)
    assert.deepEqual(inspection.manifest.max_grants,[])
    if (profile) assert.equal(profile.sha256,sha(app),'Validator digest differs from operator profile')
    assert(inspection.verified && inspection.manifest.sha256===sha(app))
    await save(roleName+'.wasm',app)
    await inspectComponent(join(cwd,roleName+'.wasm'))
    const deployment=JSON.parse(inputs['combined/review-deployment.json'])
    const {publicKey,privateKey}=generateKeyPairSync('ed25519')
    const key=publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')
    deployment.trust_roots.development.public_key=key
    await mkdir(join(cwd,'state'))
    deployment.routes['execution-store'].files[0].path=join(cwd,'state')
    deployment.identities.planner.scopes=['invoke:'+roleName]
    if (profile) {
      delete deployment.routes.checker
      deployment.routes.validator={}
    }
    delete deployment.routes.reviewer
    const envelopes={}
    for (const [role,route] of Object.entries(deployment.routes)){
      const bytes=route.infrastructure?inputs['combined/infrastructure.wasm']:app
      const manifest=JSON.stringify({...inspection.manifest,capability:role,sha256:sha(bytes),
        contract:route.infrastructure?'local.execution-store@1':contract,
        max_grants:route.infrastructure?['execution-store.manage','fs:state']:[]})
      route.component=role+'.wasm'
      route.release=role+'.json'
      envelopes[role]={manifest,key_id:'development',signature:sign(null,Buffer.from(manifest),privateKey).toString('hex')}
      await save(route.component,bytes)
      await save(route.release,JSON.stringify(envelopes[role]))
    }
    await save('active.json',JSON.stringify(deployment))
    const invoke=()=>run(host,['run','active.json','planner',roleName,contract,'input.json'],
      {cwd,timeout:90000,env:{PATH:'/usr/bin:/bin'}})
    const executions=[]
    const tests=profile ? validatorCases(profile) : [false,true].map(present=>{
      const input=JSON.stringify({controls:present?['audit','independent-review']:['audit']})
      return {name:present?'present':'absent',input,expected:{control:'independent-review',plan_sha256:sha(input),present}}
    })
    for (const {name,input,expected} of tests) {
      await save('input.json',input)
      const result=JSON.parse((await invoke()).stdout)
      assert.equal(result.status,'completed')
      const observed=JSON.parse(result.output_json)
      assert.deepEqual(observed,expected)
      executions.push({name,execution:result.execution,input,observed})
    }
    assert(executions.every(row=>row.execution) && new Set(executions.map(row=>row.execution)).size===tests.length)
    await save(roleName+'.json',JSON.stringify({...envelopes[roleName],signature:'0'.repeat(128)}))
    await assert.rejects(invoke(),error=>/signature/i.test(error.stderr??''))
    const compatibility={scope:roleName,forgegentic:version,runtimeLock:sha(lock),sdk:sha(app),abi:inspection.manifest.abi,
      status:'PASS',execution:'PASS',componentSignatures:'PASS',inspection,hostDigest,
      deploymentTestKey:key,envelopes,executions,invalidSignatureRejected:true,checkedAt:new Date().toISOString()}
    await mkdir(output,{mode:0o700})
    const put=(file,data)=>writeFile(join(output,file),data,{flag:'wx',mode:0o600})
    await put('validator.wasm',app)
    await put('compatibility.json',JSON.stringify(compatibility))
    await put('publisher.json',JSON.stringify({subject,revision,sdkVersion:profile?.sdkVersion??'1.0.0',expires:null}))
    return {output,forgegentic:version,sdk:sha(app),status:profile?'AWAITING_PUBLISHER':'CHECKER_ONLY',executions:executions.length}
  } finally {await rm(cwd,{recursive:true,force:true})}
}
