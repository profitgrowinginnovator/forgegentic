import {test, expect} from 'vitest'
import {validateDiscovery} from './studio-verify.mjs'
import {productDecisions, decisionInstructions} from './studio-decisions.mjs'
import {beginRefinement, finishRefinement} from './studio-refinement.mjs'
import {generateInitialPrototype} from './studio-lifecycle.mjs'
import {validateDraft} from './studio-generated-preview.mjs'

const report = {requirements:['Show proposals'],acceptance:['A proposal is visible'],assumptions:[],questions:[]}
const suggestion = {options:['Stop','Retry'],why:'Avoid repeated changes.'}
const fixture = () => {
  const idea = {id:'idea',productId:'p',title:'Fixes',description:'Test',
    discovery:{status:'passed',runId:'old',result:{...report,questions:['Notify?']}},answers:['Yes']}
  const state = {ideas:[idea],products:[{id:'p'}]}
  generateInitialPrototype(state,idea)
  const request = {runId:'old',digest:idea.prototype.digest,operation:'prototype',reason:'Show the whole app'}
  return {state,idea,request}
}

test('a complete brief can pass without questions, but never without acceptance',()=>{
  expect(validateDiscovery(report)).toEqual(report)
  expect(()=>validateDiscovery({...report,acceptance:[]})).toThrow()
  expect(()=>validateDiscovery({...report,suggestions:[suggestion]})).toThrow()
  expect(()=>validateDiscovery({...report,blockers:[{}]})).toThrow()
})

test('product owners see relevant choices while technical blockers stay separate',()=>{
  const questions = [
    'Which authoritative protection and independent review records can the verifier access for the pinned revision if read-only repository access omits organisation rules?',
    'Which qualified runner deadlines should be used separately for builds and tests if the installed profiles provide no defaults?',
    'Notify?', 'What happens if a fix fails?', 'Approve spending on a qualified runner?'
  ]
  const input = {...report,questions,suggestions:questions.map((_,i)=>({...suggestion,why:'Reason '+i}))}
  const result = productDecisions(input,'owner',[{clarifications:[{question:'Notify?'}]}])
  expect(result.questions).toEqual(questions.slice(3))
  expect(result.suggestions[0].why).toBe('Reason 3')
  expect(result.blockers).toHaveLength(2)
  expect(productDecisions(input,'expert',[]).questions).toEqual(questions)
  expect(new Set(['owner','technical','developer','expert'].map(mode=>decisionInstructions(mode,'update'))).size).toBe(4)
})

test('a design-only revision preserves discovery, answers and the previous frozen draft',()=>{
  const {idea,request} = fixture()
  const prior = structuredClone(idea)
  beginRefinement(idea,request,'new')
  finishRefinement(idea,{runId:'new',status:'passed',result:{
    design:{kind:'generated',sha256:'c'.repeat(64)},requirements:['Ignore the approved requirement'],questions:['More?']
  }})
  expect(idea.discovery).toEqual(prior.discovery)
  expect(idea.answers).toEqual(prior.answers)
  expect(idea.prototypeHistory).toEqual([prior.prototype])
  expect(idea.prototype).toMatchObject({revision:2,source:'old',changes:request.reason,steps:report.requirements})
  expect(idea.prototype.decision).toBeUndefined()
  validateDraft(idea.id,idea.prototype)
})

test('stale and failed revisions never replace the previous prototype',()=>{
  const {idea,request} = fixture()
  expect(()=>beginRefinement(idea,{...request,digest:'wrong'},'new')).toThrow()
  beginRefinement(idea,request,'new')
  finishRefinement(idea,{runId:'other',status:'passed'})
  expect(idea.refinement).toBeDefined()
  finishRefinement(idea,{runId:'new',status:'failed'})
  expect(idea.prototype.digest).toBe(request.digest)
  expect(idea.refinementError).toContain('unchanged')
})

test('incremental discovery keeps answers and advances automatically when only repeated questions remain',()=>{
  const {idea,state,request} = fixture()
  beginRefinement(idea,{...request,operation:'update'},'next')
  finishRefinement(idea,{status:'passed',runId:'next',result:{...report,questions:['Notify?']}})
  expect(idea.discovery.result.questions).toEqual([])
  generateInitialPrototype(state,idea)
  expect(idea.prototype.revision).toBe(2)
  expect(idea.prototype.priorRounds[0].clarifications).toEqual([{question:'Notify?',answer:'Yes'}])
})
