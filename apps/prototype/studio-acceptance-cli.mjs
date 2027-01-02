import { collectR1 } from './studio-r1-runner.mjs'
import { prepareSDK } from './studio-sdk-probe.mjs'
import { review } from './studio-independent.mjs'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { bindContract, freeze, importFG, inventory, subject, recordDecision, qualify, runtimeLock, packageSDK, acceptanceStatus } from './studio-acceptance.mjs'

async function main([root,version,action,arg,pin,extra]) {
  if (action === 'repair-intake') {
    if (!arg || pin !== undefined) throw Error('Supply one Regentic repository report.')
    const {repairIntake} = await import('./studio-repair-intake.mjs')
    return repairIntake(root,process.env.FORGEGENTIC_REPAIR_CHECKOUT,arg)
  }
  if (action === 'sync-files') {
    if(!arg || pin) throw Error('Supply one workspace as OWNER/REPO')
    const {syncWorkspace} = await import('./studio-attachment-sync.mjs')
    return syncWorkspace(root,arg)
  }
  if (action === 'bind-contract') {
    if(!arg || !pin || !extra) throw Error('Use bind-contract MERGE_ID FILE APPROVED_SHA256')
    return bindContract(root,arg,pin,extra)
  }
  if (action === 'collect-r1') {
    if (!/^[a-f0-9]{64}$/.test(arg) || !pin || !extra) throw Error('Use collect-r1 MERGE_ID ABSOLUTE_CHECKOUT IMAGE_DIGEST')
    return collectR1(join(root,'acceptance','merges',arg),pin,extra)
  }
  if (action === 'prepare-sdk') {
    if (!arg || !pin || !extra) throw Error('Use prepare-sdk COMPONENTS HOST NEW_OUTPUT')
    return prepareSDK(root,version,arg,pin,extra)
  }
  if (action === 'import-fg') return importFG(root,arg,pin)
  if (action === 'status') return acceptanceStatus(root,version,await runtimeLock())
  if (action === 'list') return inventory(root)
  if (action === 'review') {
    const id = await freeze(root,arg)
    console.error('Frozen subject '+id)
    return review(root,id)
  }
  if (action === 'inspect') {
    const e = await subject(root,arg)
    return {subject:arg,evidence:e,independent:JSON.parse(await readFile(join(root,'acceptance','subjects',arg,'independent.json'),'utf8'))}
  }
  if (action === 'owner') {
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('An interactive owner decision is required')
    console.log(JSON.stringify(await main([root,version,'inspect',arg]),null,2))
    const input = createInterface({input:process.stdin,output:process.stdout})
    try {
      const status = await input.question('Enter APPROVED, REJECTED or BLOCKED for '+arg+' ')
      const rationale = await input.question('Record your rationale and walkthrough result ')
      return await recordDecision(root,arg,'owner','Workspace owner',status,rationale)
    } finally { input.close() }
  }
  if (action === 'package-sdk') {
    if (!arg || !pin || !process.env.FORGEGENTIC_SIGNING_KEY) throw Error('Use package-sdk INPUT OUTPUT with FORGEGENTIC_SIGNING_KEY pointing at the publisher key')
    return packageSDK(root,arg,pin,version,await runtimeLock(),await readFile(process.env.FORGEGENTIC_SIGNING_KEY))
  }
  if (action === 'qualify-sdk') {
    const lock = await runtimeLock()
    return qualify(root,arg,version,lock)
  }
  throw Error('Use acceptance status, list, sync-files OWNER/REPO, bind-contract MERGE_ID FILE APPROVED_SHA256, collect-r1 MERGE_ID ABSOLUTE_CHECKOUT IMAGE_DIGEST, prepare-sdk COMPONENTS HOST NEW_OUTPUT, package-sdk INPUT OUTPUT, review DIR, inspect SUBJECT, owner SUBJECT or qualify-sdk DIR')
}

try { console.log(JSON.stringify(await main(process.argv.slice(2)),null,2)) }
catch (error) {
  console.error(error.cmd ? 'Acceptance subprocess failed. Check the configured executable and its inputs.' : error.message)
  process.exitCode = 1
}
