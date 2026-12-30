import {readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const runtime=resolve(process.argv[2])
const {verifyReleaseSDK}=await import(pathToFileURL(join(runtime,'studio-acceptance.mjs')))
const version=(await readFile(join(runtime,'version.txt'),'utf8')).trim()
const lock=await readFile(join(runtime,'runtime-lock.json'))
const {id}=await verifyReleaseSDK(join(runtime,'validator'),version,lock)
console.log('Verified signed validator',version,id)
const {releaseFiles}=await import(pathToFileURL(join(runtime,'studio-release-evidence.mjs')))
for (const project of ['forgegentic','regentic']) await releaseFiles(project)

// Exercise the installed import path in disposable state on every release target.
const {mkdtemp,rm,writeFile}=await import('node:fs/promises')
const {tmpdir}=await import('node:os')
const {default:assert}=await import('node:assert/strict')
const {acceptanceStatus}=await import(pathToFileURL(join(runtime,'studio-acceptance.mjs')))
const {restoreRegentic}=await import(pathToFileURL(join(runtime,'studio-release-evidence.mjs')))
const root=await mkdtemp(join(tmpdir(),'studio-acceptance-'))
try {
  const first=await acceptanceStatus(root,version,lock)
  assert.equal(first.validator.bundled,id)
  assert.equal(first.merges.length,0)
  await restoreRegentic(root,'profitgrowinginnovator/regentic')
  const second=await acceptanceStatus(root,version,lock)
  assert.equal(second.validator.bundled,id)
  assert.equal(second.merges.length,3)
  assert(second.merges.every(m=>!m.error && m.repository==='https://github.com/profitgrowinginnovator/regentic'))
  const r1=second.subjects.find(s=>s.package==='R1')
  assert.equal(r1.independent,'BLOCKED')
  assert.equal(r1.owner,'PENDING')
  await writeFile(join(root,'acceptance','validator.pub'),'0'.repeat(64))
  assert.equal((await acceptanceStatus(root,version,lock)).validator.bundled,'custom publisher')
} finally {await rm(root,{recursive:true,force:true})}
