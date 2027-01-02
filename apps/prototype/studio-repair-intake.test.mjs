import { afterEach, expect, test } from 'vitest'
import { createHash,generateKeyPairSync,sign,verify } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir,mkdtemp,readFile,realpath,rm,writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { repairIntake } from './studio-repair-intake.mjs'
import { missionInstructions, requiresJourneyRepair } from './studio-candidate.mjs'

let dir
afterEach(async()=>{if (dir) await rm(dir,{recursive:true,force:true})})
const sha = value => createHash('sha256').update(value).digest('hex')
const key = () => {
  const pair=generateKeyPairSync('ed25519')
  const raw=pair.publicKey.export({type:'spki',format:'der'}).subarray(-32)
  return {...pair,hex:raw.toString('hex'),raw:[...raw]}
}

async function fixture() {
  dir=await realpath(await mkdtemp(join(tmpdir(),'repair-')))
  const root=join(dir,'state'),repo=join(dir,'repo'),file=join(dir,'report.json')
  const workflow='.github/workflows/test.yml',text='permissions: write-all\n'
  await mkdir(root)
  await mkdir(join(repo,'.github/workflows'),{recursive:true})
  const git=(...args)=>execFileSync('git',['-C',repo,'-c','user.name=Test','-c','user.email=test@example.invalid',...args],{encoding:'utf8'}).trim()
  git('init','-q')
  await writeFile(join(repo,workflow),text)
  git('add',workflow)
  git('commit','-qm','fixture')
  const issuer=key(),reviewer=key(),receipt=key()
  const workspace='source',owner=sha('owner'),productId='target',checker=sha('checker'),scope=sha('scope')
  const now=Math.floor(Date.now()/1000),expires=now+86400
  const seal = data => {
    const payload=JSON.stringify(data)
    return {payload,sha256:sha(payload),algorithm:'Ed25519',publicKey:issuer.raw,
      signature:[...sign(null,Buffer.from(payload),issuer.privateKey)]}
  }
  const target={path:workflow,commit:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),
    evidence:sha(text),collected:now,control:'FG-RO-WORKFLOW',write:true}
  const original=seal(target)
  const make=(changes={})=>{
    const proposal=seal({schema:'regentic.repair.v1',workspace,version:1,creator:owner,scope,checker,
      policy:'FORGEGENTIC-REPO-PILOT · 1.0',budgetGBP:0,created:now,expires,finding:original.sha256,
      correction:'Set default contents access to read',outcome:'Read-only defaults with reviewed job exceptions',
      tests:['FG-RO-WORKFLOW','FG-PROTECTED-RELEASE','FG-COMMIT-TEST','FG-DEPENDENCY-INVENTORY'],
      target,allowedPaths:[workflow],...changes})
    const recommendation={at:now,proposal:proposal.sha256,publicKey:reviewer.raw,
      signature:[...sign(null,Buffer.from('regentic.recommend.v1\n'+proposal.payload),reviewer.privateKey)]}
    const request=seal({schema:'regentic.repair.request.v1',workspace,owner,approved:now,expires,
      idempotencyKey:proposal.sha256,proposal,recommendation})
    return {phase:'approved',workspace,proposal,original,recommendation,request}
  }
  const save=(name,data)=>writeFile(join(root,name),JSON.stringify(data),{mode:0o600})
  const trust={schema:'forgegentic.repair.trust.v1',workspace,owner,scope,checker,repository:repo,productId,workflow,
    validUntil:expires,issuer:issuer.hex,reviewer:reviewer.hex,receiptKey:receipt.hex}
  await writeFile(join(root,'repair-receipt.pem'),receipt.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600})
  await save('studio.json',{products:[{id:productId,repository:repo}],ideas:[]})
  await save('repair-trust.json',trust)
  await writeFile(file,JSON.stringify(make()))
  return {start:()=>repairIntake(root,repo,file),save,git,make,trust,receipt,file,
    state:async()=>JSON.parse(await readFile(join(root,'studio.json')))}
}

test('signed intake links a single pending mission, replays its receipt and checks fresh authority',async()=>{
  const {start,receipt,state,git,trust,save}=await fixture()
  const [first,second]=await Promise.all([start(),start()])
  expect(second).toEqual(first)
  expect(verify(null,Buffer.from(first.payload),receipt.publicKey,Buffer.from(first.signature))).toBe(true)
  const link=JSON.parse(first.payload)
  expect(link.phase).toBe('planning')
  expect((await state()).ideas).toMatchObject([{id:link.idea,repair:{mission:link.mission,baseline:link.baseline}}])
  await save('repair-trust.json',{...trust,validUntil:1})
  await expect(start()).rejects.toThrow(/expired/)
  await save('repair-trust.json',trust)
  git('commit','--allow-empty','-qm','new base')
  await expect(start()).rejects.toThrow(/revision/)
  expect((await state()).ideas).toHaveLength(1)
})

test('rejects tampering, missing approval, expanded scope and self-review before persisting',async()=>{
  const {start,save,make,trust,file,state}=await fixture()
  const bad=make()
  bad.request.signature[0]^=1
  for (const report of [bad,{...make(),phase:'recommended'},make({allowedPaths:['./']}),make({budgetGBP:1})]) {
    await writeFile(file,JSON.stringify(report))
    await expect(start()).rejects.toThrow()
  }
  await writeFile(file,JSON.stringify(make()))
  await save('repair-trust.json',{...trust,reviewer:trust.issuer})
  await expect(start()).rejects.toThrow(/authority/)
  expect((await state()).ideas).toEqual([])
})

test('missing mission receipts need an integration repair, transient test failures can retry',()=>{
  const checks='AssertionError [ERR_ASSERTION]: Missing linked Forgegentic mission receipts'
  expect(requiresJourneyRepair({failed_checks:['functional']},{checks})).toBe(true)
  expect(requiresJourneyRepair({failed_checks:['functional']},{checks:'Docker unavailable'})).toBe(false)
  expect(missionInstructions('One linked mission created')).toContain('repair-intake REPORT')
  expect(missionInstructions('Show dashboard')).toBe('')
})
