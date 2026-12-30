import {fgSubject,restoreFG,restoreRegentic} from "./studio-release-evidence.mjs"
// Only the local operator submits evidence. Candidate attachments select a gate,
// never a trust key, a command, an approval or a path into the receipt store.
import { fileURLToPath } from 'node:url'
import { createHash, verify, sign, createPrivateKey, createPublicKey } from 'node:crypto'
import { readFile, mkdir, writeFile, lstat, readdir, realpath, link, unlink } from 'node:fs/promises'
import { join, isAbsolute } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { openInputs } from './studio-files.mjs'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const hex = /^[a-f0-9]{64}$/
const revision = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const text = value => typeof value === 'string' && value.trim().length > 0
const check = (ok, message) => { if (!ok) throw Error(message) }
const store = root => join(root,'acceptance')
const folder = (root,id) => {
  check(hex.test(id), 'Invalid acceptance subject')
  return join(store(root),'subjects',id)
}
const json = async path => JSON.parse(await readFile(path,'utf8'))
async function immutable(path, bytes) {
  const tmp = path+'.'+randomUUID()
  await writeFile(tmp,bytes,{flag:'wx',mode:0o600})
  try { await link(tmp,path) }
  finally { await unlink(tmp) }
}
export async function saveExact(path,bytes) {
  try { await immutable(path,bytes) }
  catch (error) {
    if (error.code !== 'EEXIST' || !(await readFile(path)).equals(Buffer.from(bytes))) throw error
  }
}

const packageName = name=>text(name) && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(name)
// Preserve the original pinned profiles for existing manifests.
const legacyStage = name=>/^R[1-5]$/.test(name) ? Number(name.slice(1)) : undefined

function validate(e, spec) {
  const name = e.package
  check(packageName(name) && spec.package === name && spec.schema === 'gentics.acceptance.v1',
    'Invalid acceptance package')
  const required = spec.cases.filter(c => c.mandatory).map(c => c.id)
  const count = name === 'FG' ? 9 : legacyStage(name) ? 7 : undefined
  check(required.length && required.every(text) && new Set(spec.cases.map(c=>c.id)).size===spec.cases.length &&
    e.cases.length===required.length && required.every(id=>e.cases.some(c=>c.id===id)) &&
    (!count || (required.length===count && Array.from({length:count},(_,i)=>name+'-A0'+(i+1)).every(id=>required.includes(id)))),
    'Missing or duplicate mandatory cases')
  for (const c of e.cases) {
    const criterion = spec.cases.find(item=>item.id===c.id)
    check(c.expected === criterion.expected && Number.isSafeInteger(c.attempt) && c.attempt >= 1 &&
      Array.isArray(c.limitations) && c.limitations.every(text) &&
      (!c.requirements || JSON.stringify(c.requirements) === JSON.stringify(criterion.requirements)) &&
      Array.isArray(c.commands) && c.commands.every(text) && c.status === 'PASS' && [c.expected,c.observed,c.runner].every(text) && c.commands?.length &&
      Number.isSafeInteger(c.elapsed_ms) && c.elapsed_ms >= 0, 'Incomplete evidence for '+c.id)
  }
  check(e.operations?.candidate_install === 'PASS' && e.regression?.status === 'PASS' &&
    ['runner','os','arch','toolchain','started_utc'].every(k=>text(e.environment?.[k])) &&
    Number.isFinite(Date.parse(e.environment.started_utc)) && Number.isInteger(e.supervision?.human_interventions) &&
    e.supervision.human_interventions >= 0 && Array.isArray(e.supervision.unknowns) && e.supervision.unknowns.every(text) &&
    (e.supervision.currency === null || text(e.supervision.currency)) &&
    [e.operations.walkthrough_minutes,e.supervision.human_active_minutes,e.supervision.elapsed_minutes,e.supervision.model_cost]
      .every(value=>value===null || (Number.isFinite(value) && value>=0)), 'Missing installation, regression or supervision evidence')
  check(e.candidate?.length && e.candidate.every(c => text(c.repository) && revision.test(c.revision)), 'Unpinned candidate')
  return [...e.candidate,...e.cases,e.operations,e.regression].flatMap(row => {
    check(Array.isArray(row.artifacts) && row.artifacts.length, 'Missing evidence artifacts')
    return row.artifacts
  })
}

async function artifact(dir, item) {
  check(text(item.uri) && item.uri.split('/').every(x => /^[a-zA-Z0-9_.@+-]+$/.test(x) && !['..','.'].includes(x)),
    'Use relative evidence files inside the bundle')
  const path = join(await realpath(dir),item.uri)
  check(await realpath(path) === path && (await lstat(path)).isFile(), 'Unsafe evidence path')
  const bytes = await readFile(path)
  check(bytes.length > 0 && bytes.length === item.bytes && hash(bytes) === item.sha256, 'Evidence mismatch for '+item.uri)
  return bytes
}

export async function freeze(root, source, merge, generated) {
  source = await realpath(source)
  const evidence = generated ?? await json(join(source,'evidence.json'))
  delete evidence.review
  if (merge) {
    const recorded=await json(join(source,'..','contract-pin.json')).catch(error=>{if(error.code!=='ENOENT') throw error})
    if(recorded) check(recorded.revision===merge.revision && recorded.acceptance===merge.acceptance_sha256 &&
      recorded.contract===evidence.contract_sha256,'Approved contract changed')
    const row = evidence.candidate.find(c=>c.repository===merge.repository && c.revision===merge.revision)
    check(row && evidence.acceptance_sha256===merge.acceptance_sha256,'Merge evidence changed')
    for (const item of [merge.artifact,merge.observations].filter(Boolean))
      if (!row.artifacts.some(a=>isDeepStrictEqual(a,item))) row.artifacts.push(item)
  }
  const specification = await readFile(join(source,'acceptance.json'))
  const contract = await readFile(join(source,'contract.md'))
  check(contract.length && hash(contract) === evidence.contract_sha256 &&
    hash(specification) === evidence.acceptance_sha256, 'Acceptance or contract digest mismatch')
  const items = validate(evidence,JSON.parse(specification))
  if (generated) await saveExact(join(source,'evidence.json'),JSON.stringify(evidence))
  const bytes = JSON.stringify(evidence)
  const id = hash(bytes)
  const dir = folder(root,id)
  await mkdir(dir,{recursive:true,mode:0o700})
  const save = (file,data) => saveExact(join(dir,file),data)
  for (const item of items) await save(item.sha256,await artifact(source,item))
  await save('contract.md',contract)
  await save('acceptance.json',specification)
  await save('subject.json',bytes)
  return id
}

// Historical FG subjects hash the manifest, including the pre-decision evidence.
// The operator supplies a separately verified digest of the final review bundle.
export async function importFG(root,source,pin) {
  source = await realpath(source)
  const raw = await readFile(join(source,'accepted-evidence.json'))
  check(hex.test(pin) && hash(raw) === pin,'Historical review digest mismatch')
  const {review,...e} = JSON.parse(raw)
  const manifest = await readFile(join(source,'manifest.json'))
  const id = hash(manifest)
  const m = JSON.parse(manifest)
  check(e.package === 'FG' && isDeepStrictEqual(e,m.evidence), 'Historical evidence changed')
  const contract = await readFile(join(source,'contract.md'))
  const spec = await readFile(join(source,'acceptance.json'))
  check(hash(contract) === e.contract_sha256 && hash(spec) === e.acceptance_sha256,'Historical contract changed')
  const rows = [...validate(e,JSON.parse(spec)),...m.files]
  const dir = folder(root,id)
  check(review.independent.actor !== review.owner.actor,'Distinct reviewers required')
  const records = {}
  for (const role of ['independent','owner']) {
    const d = decision({...review[role],role},id,role)
    check(d.status === 'APPROVED','Historical acceptance incomplete')
    records[role+'.json'] = JSON.stringify(d)
  }
  await mkdir(dir,{recursive:true,mode:0o700})
  for (const [digest,item] of new Map(rows.map(item=>[item.sha256,item]))) {
    check(hex.test(digest),'Invalid historical artifact')
    const bytes = await artifact(source,{...item,uri:digest})
    await immutable(join(dir,digest),bytes).catch(async error=>{
      if (error.code !== 'EEXIST') throw error
      await artifact(dir,{...item,uri:digest})
    })
  }
  for (const [name,data] of Object.entries({'contract.md':contract,'acceptance.json':spec,
    'manifest.json':manifest,'historical.json':raw,'historical.sha256':pin,'subject.json':JSON.stringify(e),...records})) {
    await saveExact(join(dir,name),data)
  }
  return id
}

export async function subject(root,id) {
  const dir = folder(root,id)
  const bytes = await readFile(join(dir,'subject.json'))
  const e = JSON.parse(bytes)
  const spec = await readFile(join(dir,'acceptance.json'))
  let historical = []
  if (hash(bytes) !== id) {
    const raw = await readFile(join(dir,'manifest.json'))
    const manifest = JSON.parse(raw)
    check(e.package === 'FG' && hash(raw) === id && isDeepStrictEqual(e,manifest.evidence),'Historical subject changed')
    const bundle = await readFile(join(dir,'historical.json'))
    const {review,...original} = JSON.parse(bundle)
    check(hash(bundle) === await readFile(join(dir,'historical.sha256'),'utf8') && isDeepStrictEqual(original,e),
      'Historical decision bundle changed')
    for (const role of ['owner','independent']) {
      check(isDeepStrictEqual(await json(join(dir,role+'.json')),{...review[role],role}), 'Historical decision changed')
    }
    historical = manifest.files
  }
  check(hash(spec) === e.acceptance_sha256 &&
    hash(await readFile(join(dir,'contract.md'))) === e.contract_sha256, 'Acceptance subject changed')
  const items = validate(e,JSON.parse(spec))
  for (const item of [...items,...historical]) {
    check(hex.test(item.sha256),'Bad artifact digest')
    await artifact(dir,{...item,uri:item.sha256})
  }
  return e
}

function decision(d,id,role) {
  check(d.subject_sha256 === id && d.role === role && text(d.actor) && text(d.rationale) &&
    ['APPROVED','REJECTED','BLOCKED'].includes(d.status), 'Invalid '+role+' decision')
  return d
}
export async function recordDecision(root,id,role,actor,status,rationale) {
  check(['independent','owner'].includes(role), 'Unknown decision role')
  await subject(root,id)
  const dir = folder(root,id)
  if (role === 'owner') {
    const prior = decision(await json(join(dir,'independent.json')),id,'independent')
    check(prior.actor !== actor && prior.status === 'APPROVED','Independent approval required first')
  }
  const d = decision({role,actor,status,rationale,subject_sha256:id,at:new Date().toISOString()},id,role)
  await immutable(join(dir,role+'.json'),JSON.stringify(d))
  return d
}

export async function accepted(root,id) {
  const dir = folder(root,id)
  const e = await subject(root,id)
  const reviews = await Promise.all(['independent','owner'].map(async role =>
    decision(await json(join(dir,role+'.json')),id,role)))
  check(reviews.every(r=>r.status==='APPROVED') && reviews[0].actor !== reviews[1].actor,'Separate approvals required')
  return {id,e,reviews}
}

async function ids(dir) {
  return (await readdir(dir).catch(err => { if (err.code === 'ENOENT') return []; throw err })).filter(x=>hex.test(x))
}

export async function inventory(root) {
  const rows = []
  for (const id of await ids(join(store(root),'subjects'))) {
    const dir = folder(root,id)
    try {
      const e = await json(join(dir,'subject.json'))
      const row = {id,package:e.package,candidate:e.candidate.map(c=>c.revision)}
      for (const role of ['independent','owner']) {
        const d = await json(join(dir,role+'.json')).catch(err=>{if(err.code!=='ENOENT') throw err})
        row[role] = d ? decision(d,id,role).status : 'PENDING'
      }
      if (row.owner === 'APPROVED') await accepted(root,id)
      rows.push(row)
    } catch (error) { rows.push({id,error:error.message}) }
  }
  return rows
}

// The trusted signing key lives outside all project/attachment directories.
const publisher='939a8f77584a806ac93fbe0b59190de3e887d05b2c71dc74b1c2113588cfdb5a'

async function sdk(root,dir,version,lock) {
  const key = (await readFile(join(store(root),'validator.pub'),'utf8')).trim()
  const verified=await signedPayload(dir,version,lock,key)
  await verifySubject(root,verified.q)
  return verified
}

async function signedPayload(dir,version,lock,key) {
  const bytes = await readFile(join(dir,'qualification.json'))
  const q = JSON.parse(bytes)
  const sig = (await readFile(join(dir,'qualification.sig'),'utf8')).trim()
  check(hex.test(key) && /^[a-f0-9]{128}$/.test(sig) && verify(null,bytes,{
    key:Buffer.from('302a300506032b6570032100'+key,'hex'),format:'der',type:'spki'
  },Buffer.from(sig,'hex')), 'Invalid validator SDK signature')
  await verifyReport(dir,version,lock,q)
  return {id:hash(bytes),q}
}

async function verifySubject(root,q) {
  const fg = await accepted(root,q.subject)
  check(fg.e.package === 'FG' && fg.e.candidate.some(c=>c.revision===q.revision && /(^|\/)forgegentic$/i.test(c.repository)),
    'Validator SDK has no matching FG acceptance')
}

export async function verifyReleaseSDK(dir,version,lock) {
  const result=await signedPayload(dir,version,lock,publisher)
  check(result.q.sdk.uri==='validator.wasm' && result.q.compatibility.uri==='compatibility.json','Invalid release SDK paths')
  return result
}

export async function installReleaseSDK(root,version,lock,dir=fileURLToPath(new URL('./validator/',import.meta.url))) {
  const pin=join(store(root),'validator.pub')
  const existing=await readFile(pin,'utf8').catch(error=>{if(error.code!=='ENOENT') throw error})
  if(existing!==undefined && existing.trim()!==publisher) return 'custom publisher'
  const {q}=await verifyReleaseSDK(dir,version,lock)
  await mkdir(store(root),{recursive:true,mode:0o700})
  if(existing===undefined) await saveExact(pin,publisher)
  if (!await accepted(root,q.subject).catch(error=>{if(error.code!=='ENOENT') throw error})) {
    if (q.subject!==fgSubject) return 'Awaiting matching FG acceptance'
    try {await restoreFG(root,importFG)}
    catch(error) {if(error.code==='ENOENT') return 'Awaiting matching FG acceptance'; throw error}
  }
  // The release publisher validated the component and its exports before signing.
  // Only these exact bytes may reuse that inspection. External imports always run wasm-tools.
  return qualify(root,dir,version,lock,async file=>{
    check(hash(await readFile(file))===q.sdk.sha256,'Release component changed')
  })
}

async function verifyReport(dir,version,lock,q) {
  check(q.schema === 'forgegentic.validator.v1' && text(q.sdkVersion) && q.forgegentic === version &&
    q.fastgentic === JSON.parse(lock).version && q.runtimeLock === hash(lock) &&
    Number.isSafeInteger(q.expires) && q.expires > Date.now(), 'Incompatible or expired SDK qualification')
  const report = JSON.parse(await artifact(dir,q.compatibility))
  check(report.status === 'PASS' && report.sdk === q.sdk.sha256 && report.runtimeLock === q.runtimeLock &&
    report.forgegentic === version && report.componentSignatures === 'PASS','Invalid SDK compatibility evidence')
  check(report.scope!=='checker' && report.inspection?.manifest?.contract!=='forgegentic.checker@1',
    'Plan checker evidence cannot qualify a solution validator')
  const manifest=report.inspection?.manifest
  check(report.scope==='validator' && manifest?.capability==='validator' &&
    manifest.contract==='forgegentic.validator@1' && report.invalidSignatureRejected===true &&
    Array.isArray(report.executions) && report.executions.length===3 &&
    ['valid','missing','tampered'].every(name=>report.executions.some(run=>
      run?.name===name && text(run.execution) && text(run.input) &&
      run.observed?.status===(name==='valid'?'PASS':'FAIL'))),
    'Incomplete validator compatibility evidence')
  const wasm = await artifact(dir,q.sdk)
  check(wasm.length > 8 && wasm.subarray(0,8).toString('hex') === '0061736d0d000100' &&
    report.abi === 'fastgentic:runtime/application@0.1.0' && report.execution === 'PASS' &&
    report.inspection?.verified === true && report.inspection.manifest?.sha256 === q.sdk.sha256 &&
    report.inspection.manifest.abi === report.abi, 'Signed SDK needs matching inspection and runtime execution evidence')
}

// Publisher operation only. Never load a signing key from a project or an SDK bundle.
export async function packageSDK(root,input,output,version,lock,pem,inspect=inspectComponent) {
  const key = createPrivateKey(pem)
  const pinned = (await readFile(join(store(root),'validator.pub'),'utf8')).trim()
  check(key.asymmetricKeyType==='ed25519' &&
    createPublicKey(key).export({format:'der',type:'spki'}).subarray(-32).toString('hex')===pinned,
    'Signing key does not match the trusted publisher')
  const {subject,revision,sdkVersion,expires} = await json(join(input,'publisher.json'))
  await mkdir(output,{mode:0o700})
  const copy = async uri=>{
    const data = await readFile(join(input,uri))
    await immutable(join(output,uri),data)
    return {uri,sha256:hash(data),bytes:data.length}
  }
  const q = {schema:'forgegentic.validator.v1',subject,revision,sdkVersion,expires,
    forgegentic:version,fastgentic:JSON.parse(lock).version,runtimeLock:hash(lock),
    sdk:await copy('validator.wasm'),compatibility:await copy('compatibility.json')}
  await verifyReport(output,version,lock,q)
  await verifySubject(root,q)
  await inspect(join(output,q.sdk.uri))
  const bytes = Buffer.from(JSON.stringify(q))
  await immutable(join(output,'qualification.json'),bytes)
  await immutable(join(output,'qualification.sig'),sign(null,bytes,key).toString('hex'))
  return (await sdk(root,output,version,lock)).id
}

export async function inspectComponent(file) {
  const run = promisify(execFile)
  const options = { timeout:30000, maxBuffer:4*1024*1024 }
  const tool = process.env.FORGEGENTIC_WASM_TOOLS || 'wasm-tools'
  check(tool==='wasm-tools' || isAbsolute(tool),'Set FORGEGENTIC_WASM_TOOLS to an absolute path')
  const info = await run(tool,['--version'],options).catch(()=>null)
  check(/^wasm-tools 1\.264\.0(?:\s|$)/.test(info?.stdout??''),'Set FORGEGENTIC_WASM_TOOLS to the trusted Fastgentic wasm-tools 1.264.0 executable')
  await run(tool,['validate','--features','all',file],options)
  const {stdout} = await run(tool,['component','wit',file],options)
  check(/^\s*export fastgentic:runtime\/application@0\.1\.0;/m.test(stdout),'Missing Fastgentic application export')
}

export async function qualify(root,source,version,lock,inspect=inspectComponent) {
  source = await realpath(source)
  const {id,q} = await sdk(root,source,version,lock)
  const dir = join(store(root),'sdk',id)
  await mkdir(dir,{recursive:true,mode:0o700})
  check(q.sdk.uri === 'validator.wasm' && q.compatibility.uri === 'compatibility.json','Unexpected SDK filenames')
  for (const file of ['validator.wasm','compatibility.json','qualification.sig','qualification.json']) {
    if (file === 'qualification.json') await inspect(join(dir,'validator.wasm'))
    await saveExact(join(dir,file),await readFile(join(source,file)))
  }
  check((await sdk(root,dir,version,lock)).id === id,'SDK changed during registration')
  return id
}

function predecessor(gate) {
  const stage = legacyStage(gate.name)
  return stage ? (stage > 1 ? 'R'+(stage-1) : undefined) : gate.previous
}

export async function packageGate(files, capture) {
  if (!files?.sha256) {
    const legacy = files?.manifest ? await json(files.manifest) : (files ?? []).map(f=>f.name)
    check(!legacy.some(name=>/(^|\/)acceptance\.json$|^Regentic-0[1-5].*\.zip$/i.test(name)),
      'Reattach the acceptance files for digest verification before starting work')
    return
  }
  const entries = await openInputs(files,{phase:'planning',worker:'acceptance-preflight',attempt:1},()=>{})
  const found = new Map()
  for (const item of entries.filter(x=>/(^|\/)acceptance\.json$/i.test(x.name))) {
    if (item.size > 1024*1024) throw Error('Acceptance specification exceeds 1 MiB')
    const bytes = await item.read()
    const spec = JSON.parse(bytes)
    if (spec.schema !== 'gentics.acceptance.v1') continue
    check(packageName(spec.package),'Unsupported Gentics checkpoint')
    if (spec.package !== 'FG') {
      const gate={name:spec.package,digest:item.sha256}
      if (!legacyStage(spec.package)) {
        check(Array.isArray(spec.cases) && spec.cases.some(c=>c.mandatory===true) &&
          spec.cases.every(c=>text(c.id)) && new Set(spec.cases.map(c=>c.id)).size===spec.cases.length,
          'Invalid acceptance criteria')
        if (spec.previous!==undefined) {
          check(packageName(spec.previous) && spec.previous!==spec.package,'Invalid previous package')
          gate.previous=spec.previous
        }
      }
      if (legacyStage(spec.package) && spec.previous != null)
        check(spec.previous===predecessor(gate),'Conflicting package predecessor for '+gate.name)
      const existing = found.get(gate.name)
      check(!existing || existing.gate.digest===gate.digest,'Conflicting acceptance specifications for '+gate.name)
      found.set(gate.name,{gate,bytes})
    }
  }
  if (!found.size) return
  // Only a single linear chain identifies a unique build target. The order
  // of uploaded files is immaterial. A reference is never an approval.
  const targets = new Set(found.keys())
  for (const {gate} of found.values()) targets.delete(predecessor(gate))
  const ambiguous = 'Attach one target package and its prerequisite chain. Found '+[...found.keys()].join(', ')
  check(targets.size===1,ambiguous)
  const target = found.get([...targets][0])
  const seen = new Set()
  for (let row=target; row; row=found.get(predecessor(row.gate))) {
    check(!seen.has(row.gate.name),ambiguous)
    seen.add(row.gate.name)
  }
  check(seen.size===found.size,ambiguous)
  const prior = found.get(predecessor(target.gate))
  if (prior) target.gate.previousDigest = prior.gate.digest
  capture?.(target.bytes)
  return target.gate
}

// Record an operator-approved contract for one immutable verified merge.
export async function bindContract(root,id,source,pin) {
  check(hex.test(id) && hex.test(pin),'Expected merge ID and approved SHA-256')
  const dir=join(store(root),'merges',id),bundle=join(dir,'bundle')
  const merge=await json(join(dir,'merge.json'))
  const spec=await readFile(join(bundle,'acceptance.json'))
  check(hash(spec)===merge.acceptance_sha256 && revision.test(merge.revision),'Merge or specification changed')
  const bytes=await readFile(source)
  check(bytes.length && hash(bytes)===pin,'Approved contract digest mismatch')
  await saveExact(join(bundle,'contract.md'),bytes)
  const receipt={merge:id,revision:merge.revision,acceptance:merge.acceptance_sha256,contract:pin}
  await saveExact(join(dir,'contract-pin.json'),JSON.stringify(receipt))
  return receipt
}

async function mergeSummaries(root) {
  const merges = []
  for (const id of await ids(join(store(root),'merges'))) {
    const dir = join(store(root),'merges',id)
    let merge
    try {
      merge = await json(join(dir,'merge.json'))
      const checklist = await json(join(dir,'checklist.json'))
      const pointer=await json(join(dir,'current-review.json')).catch(error=>{if(error.code!=='ENOENT')throw error})
      if(pointer && (!/^recovery-[a-zA-Z0-9]+$/.test(pointer.folder) || !hex.test(pointer.id))) throw Error('Invalid review pointer')
      const status=await json(join(dir,'evidence-status.json')).catch(error=>{if(error.code!=='ENOENT')throw error})
      const bundle = join(dir,pointer?.folder??'bundle')
      const files = await readdir(bundle)
      const {observations} = await import('./studio-r1-runner.mjs')
      const report = await observations(dir,merge)
      const {failedResults}=await import('./studio-merge-review.mjs')
      const results=files.includes('results.json') ? await failedResults(bundle,merge) : undefined
      const failures=results ? [...results.cases.filter(c=>c.probe==='FAIL').map(c=>c.id),
        ...results.regression.filter(c=>c.status==='FAIL').map(c=>c.phase)] : []
      merges.push({id,subject:pointer?.id,blocked:status?.revision===merge.revision?status.blocked:undefined,verified:merge.verified,failures,observations:report && {id:report.id,probes:report.cases.map(({id,probe,observed})=>({id,probe,observed})),
        regressions:report.regression.map(({phase,status})=>({phase,status}))},package:checklist.package,repository:merge.repository,pr:merge.pr,revision:merge.revision,
        acceptance:merge.acceptance_sha256,bundle,
        missing:[...(!files.includes('contract.md')?['contract.md']:[]),
          ...(!files.includes('results.json')&&!files.includes('evidence.json')?['results.json or evidence.json']:[])]})
    } catch { merges.push({id,repository:merge?.repository,revision:merge?.revision,acceptance:merge?.acceptance_sha256,error:'Incomplete merge receipt or invalid observations'}) }
  }
  return merges
}

export async function acceptanceStatus(root,version,lock) {
  const bundled=await installReleaseSDK(root,version,lock).catch(error=>error.code==='ENOENT'?undefined:error.message)
  const merges = await mergeSummaries(root)
  const key = await readFile(join(store(root),'validator.pub'),'utf8').catch(()=> '')
  const validator = {...(bundled && {bundled}),trustedKey:hex.test(key.trim()),qualifications:[]}
  const draft=join(store(root),'publisher-'+version)
  const compatibility = await json(join(draft,'compatibility.json')).catch(()=>null)
  if (compatibility?.forgegentic===version && compatibility.runtimeLock===hash(lock))
    validator.unsignedDraft={directory:draft,scope:compatibility.scope??compatibility.inspection?.manifest?.capability}
  for (const id of await ids(join(store(root),'sdk'))) {
    try {
      const dir=join(store(root),'sdk',id)
      if((await json(join(dir,'qualification.json'))).forgegentic!==version) continue
      const verified = await sdk(root,dir,version,lock)
      check(verified.id===id,'SDK receipt digest mismatch')
      validator.qualifications.push({id,version:verified.q.sdkVersion,expires:verified.q.expires})
    } catch(error) { validator.qualifications.push({id,error:error.message}) }
  }
  if(validator.qualifications.some(row=>!row.error)) delete validator.unsignedDraft
  return {version,subjects:await inventory(root),merges,validator}
}

// Presentation only. Keep all merge reports in the checkout-bound decision.
async function currentFindings(root, reports) {
  if (!reports.length) return []
  const replaced = new Set()
  const running = new Set()
  const awaitingReview = new Set()
  const candidates = join(root,'candidates')
  for (const key of await ids(candidates)) {
    const directory = join(candidates,key)
    const attempts = (await readdir(directory).catch(()=>[])).filter(s=>/^attempt-[1-9]\d*$/.test(s))
    const latest = Math.max(...attempts.map(s=>Number(s.slice(8))))
    for (const name of attempts) {
      const dir = join(directory,name)
      const repair = await json(join(dir,'acceptance-repair.json')).catch(()=>null)
      if (!repair?.sourceMerge) continue
      const source = reports.find(r=>!r.error && r.id===repair.sourceMerge && r.revision===repair.merge &&
        r.pr===repair.pr && r.acceptance===repair.acceptance)
      if (!source) continue
      const files = await readdir(dir).catch(()=>[])
      if (name==='attempt-'+latest && files.includes('active')) running.add(source.id)
      if (!files.includes('publication.json')) {
        if (name==='attempt-'+latest && files.includes('run') && !files.includes('active')) {
          const status = await promisify(execFile)('sqlite3',['-readonly','-batch','-init','/dev/null',
            join(dir,'run','run.sqlite'),'SELECT status FROM tasks WHERE position=0;'],{timeout:3000}).catch(()=>null)
          if (status?.stdout.trim()==='passed') awaitingReview.add(source.id)
        }
        continue
      }
      const pr = await json(join(dir,'publication.json')).catch(()=>null)
      if (pr?.url && pr.headRefOid && reports.some(r=>!r.error && r.id!==source.id &&
          r.package===source.package && r.acceptance===source.acceptance && r.repository===source.repository &&
          r.pr===pr.url && r.verified===pr.headRefOid)) replaced.add(source.id)
    }
  }
  const current = reports.filter(r=>!replaced.has(r.id))
  return (current.length ? current : reports).map(r=>({...r,repairRunning:running.has(r.id),repairReady:awaitingReview.has(r.id)}))
}

export async function prerequisites(root,gate,history,version,lock,localOnly=false) {
  if (!gate) return
  const n = legacyStage(gate.name)
  const missing = []
  const rows = await inventory(root)
  const receipt = localOnly ? {} : {gate,base:history.project.base,repository:history.project.repository}
  const prior = predecessor(gate)
  if (prior) {
    const reports = (await mergeSummaries(root)).filter(m=>(m.package===prior || m.error) && m.repository===history?.project?.repository)
    const failed = report=>report.error ? [report.error] : [...new Set([
      ...report.failures,
      ...report.observations?.probes.filter(p=>p.probe!=='PASS').map(p=>p.id) ?? [],
      ...report.observations?.regressions.filter(r=>r.status!=='PASS').map(r=>r.phase) ?? [],
    ])]
    let possible = false
    for (const row of rows.filter(r=>r.package===prior && r.owner==='APPROVED')) {
      const {e} = await accepted(root,row.id)
      if ((!gate.previousDigest || e.acceptance_sha256===gate.previousDigest) &&
          (!history?.project?.repository || e.candidate.some(c=>c.repository===history.project.repository))) {
        possible = true
        break
      }
    }
    if (localOnly && !possible) missing.push(prior+' needs independent and owner approvals. Open the merged '+prior+' idea in Work → Review and check its acceptance evidence')
    if (localOnly && !possible) {
      for (const report of await currentFindings(root,reports)) {
        const issues=failed(report)
        if (report.repairRunning) {
          missing.push((report.pr || report.revision)+' has a repair in progress for '+(issues.join(', ') || prior)+'. Follow '+prior+' in Work → Build')
          continue
        }
        if (report.repairReady) {
          missing.push('The repair for '+(issues.join(', ') || prior)+' passed local checks and is awaiting deployment in '+prior+' → Review. Merge it before acceptance')
          continue
        }
        if (issues.length) missing.push((report.pr || report.revision)+' failed '+issues.join(', ')+'. Open '+prior+' → Review for the recorded findings and repair')
        else if(report.blocked) missing.push((report.pr || report.revision)+' evidence blocked. '+report.blocked.slice(0,600))
        else if(report.subject && rows.some(row=>row.id===report.subject && row.independent==='APPROVED' && row.owner==='PENDING'))
          missing.push('Independent review passed. Record the owner walkthrough in '+prior+' → Review')
        else if(report.missing.length) missing.push((report.pr || report.revision)+(report.observations?' passed diagnostics.':'')+' Review bundle still needs '+report.missing.join(' and '))
      }
    }
    for (const item of localOnly ? [] : history.evidence) {
      if (gate.previousDigest && item.acceptance!==gate.previousDigest) continue
      if (reports.some(r=>r.revision===item.merge && r.acceptance===item.acceptance && failed(r).length)) continue
      for (const row of rows.filter(r=>r.package===prior && r.owner==='APPROVED')) {
        const {id,e,reviews} = await accepted(root,row.id)
        if (reports.some(r=>r.revision===item.merge && r.acceptance===item.acceptance && r.subject && r.subject!==id)) continue
        if (item.acceptance !== e.acceptance_sha256 ||
            !e.candidate.some(c => c.repository === history.project.repository && c.revision === item.merge)) continue
        receipt.previous = {package:prior,subject:id,revision:item.merge,pr:item.pr,
          acceptance:e.acceptance_sha256,contract:e.contract_sha256,cases:e.cases.map(c=>c.id),
          decisions:reviews.map(({role,status,subject_sha256})=>({role,status,subject_sha256}))}
        break
      }
      if (receipt.previous) break
    }
    if (!localOnly && !receipt.previous) missing.push(prior+' needs independent and owner approval for its verified merge and exact acceptance specification')
  }
  if (!n || [1,2,4].includes(n)) {
    if (process.env.FORGEGENTIC_VALIDATOR_BUNDLE) {
      try { await qualify(root,process.env.FORGEGENTIC_VALIDATOR_BUNDLE,version,lock) }
      catch (error) { missing.push('Configured validator SDK could not be registered. '+(error.code==='ENOENT'?'Check the publisher key and bundle files':error.message)) }
    }
    const fg = rows.some(row=>row.package==='FG' && row.owner==='APPROVED')
    if (!fg) missing.push('FG-A01–FG-A09 acceptance missing')
    const key = await readFile(join(store(root),'validator.pub'),'utf8').catch(()=> '')
    let reason = (hex.test(key.trim())?'':'missing trusted publisher key. ') +
      'Missing signed qualification. Register the matching publisher bundle with forgegentic acceptance qualify-sdk DIR'
    for (const id of await ids(join(store(root),'sdk'))) {
      try {
        const dir = join(store(root),'sdk',id)
        const verified = await sdk(root,dir,version,lock)
        check(verified.id === id,'SDK receipt digest mismatch')
        const q = verified.q
        receipt.validator = {qualification:id,subject:q.subject,revision:q.revision,version:q.sdkVersion,
          forgegentic:version,fastgentic:q.fastgentic,runtimeLock:q.runtimeLock,sha256:q.sdk.sha256,
          compatibility:q.compatibility.sha256,expires:q.expires,path:join(dir,q.sdk.uri)}
        break
      } catch (error) { reason = error.code ? 'incomplete trust or evidence files' : error.message }
    }
    if (!receipt.validator) missing.push('Validator SDK for Forgegentic '+version+': '+reason)
  }
  const engine = process.env.FORGEGENTIC_STUDIO_ENGINE
  const command = engine && isAbsolute(engine) ? JSON.stringify(engine) : 'forgegentic'
  check(!missing.length,gate.name+' blocked before worker dispatch. '+missing.join('. ')+'. Run '+command+' acceptance status.')
  if (!localOnly) return receipt
}

export async function runtimeLock() {
  return readFile(new URL('./runtime-lock.json',import.meta.url)).catch(error=>{
    if (error.code !== 'ENOENT') throw error
    return readFile(new URL('../../engine/sdlc/runtime-lock.json',import.meta.url))
  })
}

export async function preflight(root,gate,history,localOnly=false) {
  if (!gate) return
  const lock = await runtimeLock()
  const version = process.env.FORGEGENTIC_ENGINE_VERSION || (await readFile(new URL('./version.txt',import.meta.url),'utf8')).trim()
  await installReleaseSDK(root,version,lock).catch(error=>{if(error.code!=='ENOENT') console.warn(error.message)})
  await restoreRegentic(root,history?.project?.repository)
  return prerequisites(root,gate,history,version,lock,localOnly)
}
