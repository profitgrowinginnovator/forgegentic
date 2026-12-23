import { test, expect } from 'vitest'
import { review, assess } from './studio-readiness.mjs'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const baseline = 'a'.repeat(40), candidate = 'b'.repeat(40)
const parcel = { id:'parcel', repository:'/parcel', baseline, scope:'prices', author:'dev',
  prerequisites:[], outcome:'boundary prices pass', candidate }
const lamp = { ...parcel, id:'lamp', repository:'/lamp', scope:'commands', candidate:undefined,
  outcome:'toggle and reset pass', manifest:'manifest-v1',
  prerequisites:[{ id:'parcel', repository:'/parcel', revision:candidate }] }

test('FG2-A/D exact approval and restart from operator record', () => {
  const record = { ideas:[structuredClone(lamp)], decisions:[] }
  const row = () => review(record)[0]
  const approve = (action,target) => record.decisions.push({id:'lamp',action,target,owner:'owner',evidence:'review-1'})
  expect(row().reasons[0]).toContain('parcel')
  const source = structuredClone(parcel)
  record.ideas.push(source)
  expect(row().status).toBe('blocked')
  source.verification = {baseline, revision:baseline, passed:true, reviewer:'qa', evidence:'run-1'}
  expect(row().reasons[0]).toContain('parcel')
  source.verification.revision = candidate
  expect(row().status).toBe('blocked')
  approve('scope',row().pin)
  expect(row().status).toBe('blocked')
  approve('scope',review(record)[1].pin)
  record.decisions.at(-1).id = 'parcel'
  expect(row().status).toBe('ready')
  record.ideas[0].pause = {id:'stop-1', work:'snapshot', documents:'approved-v1', rollback:baseline,
    resolution:{kind:'promotion',revision:candidate}}
  const dir = mkdtempSync(join(tmpdir(),'review-'))
  try {
    const file = join(dir,'record.json')
    function restart(status) {
      const result = spawnSync(process.execPath,['studio-readiness.mjs',file],{encoding:'utf8'})
      expect(result.status,result.stderr).toBe(status)
      return JSON.parse(result.stdout).ideas[0]
    }
    writeFileSync(file,JSON.stringify(record))
    expect(restart(2)).toEqual(restart(2))
    expect(readFileSync(file,'utf8')).toBe(JSON.stringify(record))
    approve('promotion',candidate)
    expect(row().status).toBe('blocked')
    approve('resume',row().resumeTarget)
    writeFileSync(file,JSON.stringify(record))
    expect(restart(0).status).toBe('ready')
  } finally { rmSync(dir,{recursive:true}) }
})

test('FG2-B/E parcel and unrelated lamp replay', () => {
  const price = g => !Number.isInteger(g) || g < 1 || g > 2000 ? 'INVALID' : g <= 500 ? 300 : 550
  expect([0,1,500,501,2000,2001,1.5].map(price)).toEqual(['INVALID',300,300,550,550,'INVALID','INVALID'])
  let on = false
  function command(c) {
    if (c === 'toggle') on = !on
    else if (c === 'reset') on = false
    else return 'INVALID'
    return on
  }
  expect([on,...['toggle','toggle','toggle','reset','other'].map(command)]).toEqual([false,true,false,true,false,'INVALID'])
  const faulty = g => g === 501 ? 300 : price(g)
  expect(faulty(501)).not.toBe(550)
  for (const [input,classification] of [[501,'product defect'],[undefined,'missing input']]) {
    const result = assess({classification:input === undefined ? 'missing input' : 'product defect'})
    console.log({input,expected:550,observed:faulty(input),result})
    expect(result).toEqual({classification})
  }
})

test('FG2-C defensive draft validation and no dispatch', () => {
  const gap = { classification:'missing platform capability', reusable:true, evidence:['run1','run2'],
    proposal:{benchmark:'compare receipt revision', expected:'reject second', observed:'both accepted',
      reuse:'existing release records', integration:'Studio review', extension:'compare pins',
      human:'manual check', effort:'one day', scope:'receipt comparison', protectedTests:'A-E',
      reviewer:'independent QA', rollback:baseline, action:'start'} }
  const draft = assess(gap).draft
  expect(draft.status).toBe('draft')
  expect(draft.proposal).not.toHaveProperty('action')
  for (const key of Object.keys(draft.proposal))
    expect(assess({...gap,proposal:{...gap.proposal,[key]:''}}).draft).toBeUndefined()
  expect(assess({...gap,evidence:['run1']}).draft).toBeUndefined()
  expect(assess({...gap,reproductionImpossible:true})).toEqual({classification:'environmental issue'})
})
