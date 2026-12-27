import { review } from './studio-independent.mjs'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline/promises'
import { freeze, importFG, inventory, subject, recordDecision, qualify, runtimeLock, packageSDK, acceptanceStatus } from './studio-acceptance.mjs'

async function main([root,version,action,arg,pin]) {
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
  throw Error('Use acceptance status, list, package-sdk INPUT OUTPUT, review DIR, inspect SUBJECT, owner SUBJECT or qualify-sdk DIR')
}

try { console.log(JSON.stringify(await main(process.argv.slice(2)),null,2)) }
catch (error) {
  console.error(error.cmd ? 'Independent review did not finish. Check Codex CLI availability and authentication.' : error.message)
  process.exitCode = 1
}
