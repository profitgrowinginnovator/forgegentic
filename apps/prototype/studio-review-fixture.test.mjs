import { test, expect } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { signedDecision } from '../../engine/src/cli/verifier_profile/review-fixture.cjs'
import { requiresJourneyRepair } from './studio-candidate.mjs'

test('signed reviewer uploads are opt-in, bounded and scoped to the current journey step', async () => {
  const dir = mkdtempSync(join(tmpdir(),'review-'))
  const uploads = []
  const field = {
    and:()=>field, filter:()=>field, waitFor:async()=>{},
    setInputFiles:async file=>uploads.push(file),
  }
  const app = {locator:()=>field,getByLabel:(label,options)=>{
    expect(label).toBe('Signed decision')
    expect(options.exact).toBe(true)
    return field
  }}
  const upload = n => signedDecision(app,{action:'Recommend repair'},n,{4:'Signed decision'},dir)
  const path = join(dir,'review-4.sig')
  try {
    await upload(3)
    expect(uploads).toEqual([])
    writeFileSync(path,Buffer.alloc(65))
    await expect(upload(4)).rejects.toThrow(/Invalid offline/)
    writeFileSync(path,Buffer.alloc(63))
    await expect(upload(4)).rejects.toThrow(/64-byte/)
    const bytes = Buffer.alloc(64,9)
    writeFileSync(path,bytes)
    await upload(4)
    expect(uploads).toEqual([{name:'review.sig',mimeType:'application/octet-stream',buffer:bytes}])
    if (process.platform !== 'win32') {
      rmSync(path)
      symlinkSync('review-4.sig',path)
      await expect(upload(4)).rejects.toThrow()
    }
  } finally { rmSync(dir,{recursive:true,force:true}) }
})

test('only confirmed browser journey mismatches require repair',()=>{
  const report = {failed_checks:['usability']}
  const result = {failure:'390px: After “Recommend repair”, expected to see “Reviewed · awaiting owner”.'}
  expect(requiresJourneyRepair(report,result)).toBe(true)
  expect(requiresJourneyRepair(report,{failure:'Browser did not start'})).toBe(false)
  expect(requiresJourneyRepair({failed_checks:['functional']},result)).toBe(false)
})
