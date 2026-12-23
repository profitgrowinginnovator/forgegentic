#!/bin/sh
. ./forgegentic.verify/environment.sh

cargo build --manifest-path engine/Cargo.toml --locked --offline
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'

const cases = JSON.parse(readFileSync('contracts/v1/cases.json', 'utf8'))
const waiting = cases.find(test => test.name === 'waiting')
assert.ok(waiting, 'The representative waiting workflow fixture is missing')
const input = JSON.stringify(waiting.request)
const iterations = 50
const limitMs = 10_000
const start = performance.now()
for (let index = 0; index < iterations; index++) {
  const result = spawnSync('/work/target/debug/forgegentic', {
    input,
    encoding: 'utf8',
    timeout: 1000,
  })
  if (result.error) throw result.error
  assert.equal(result.status, waiting.exitCode)
  assert.deepEqual(JSON.parse(result.stdout), waiting.response)
}
const elapsedMs = performance.now() - start
console.log(`${iterations} CLI evaluations in ${elapsedMs.toFixed(0)} ms (limit ${limitMs} ms)`)
assert.ok(elapsedMs <= limitMs, 'CLI evaluation workload exceeded its time budget')
JS
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { openInputs, saveFiles, discoveryFiles } from './apps/prototype/studio-files.mjs'
const root = await mkdtemp('/tmp/idea-perf-')
try {
  const start = performance.now()
  const product = { id: 'test', repository: '/repo' }
  for (let id = 0; id < 50; id++) {
    const idea = { id }
    const text = [String(id).padEnd(8192, 'x'), 'second-' + id]
    await saveFiles(root, idea, product, text.map((value, i) => ({
      name: i + '.md', data: Buffer.from(value).toString('base64')
    })))
    const pin = await discoveryFiles(root, idea, product,true)
    const events = []
    const docs = await openInputs(pin,{phase:'discovery',worker:'benchmark',attempt:id+1},e=>events.push(e))
    assert.deepEqual(await Promise.all(docs.map(async doc => (await doc.read()).toString())), text)
    assert.equal(events.filter(e=>e.outcome==='full').length,2)
  }
  const elapsed = performance.now() - start
  console.log('50 two-file submissions and discovery reads in', elapsed.toFixed(0), 'ms (limit 5000 ms)')
  assert.ok(elapsed <= 5000)
} finally { await rm(root, { recursive: true }) }
JS
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { validate, contextJSON } from './apps/prototype/studio-answers.mjs'
const answers = ['A','B'].map(id => id + 'é'.repeat(16383))
const instructions = '  - guidance\n'.repeat(1000)
const start = performance.now()
for (let i = 0; i < 100; i++) {
  assert.equal(validate(answers,instructions,2),'')
  const input = { answers, additionalInstructions:instructions }
  assert.deepEqual(JSON.parse(contextJSON(input)),input)
}
const ms = performance.now() - start
console.log('100 discovery context round trips',ms,'ms, limit 3000 ms')
assert.ok(ms < 3000)
JS
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { review } from './apps/prototype/studio-readiness.mjs'
const ideas = Array.from({length:100},(_,i)=>({id:String(i),repository:'/repo',baseline:'a'.repeat(40),
  scope:'fixture',author:'dev',outcome:'passes',prerequisites:[]}))
const start = performance.now()
for(let i=0;i<100;i++) assert.equal(review({ideas,decisions:[]}).filter(r=>r.status==='blocked').length,100)
const elapsed = performance.now()-start
console.log('10000 readiness checks',elapsed,'ms, limit 3000')
assert.ok(elapsed < 3000)
JS
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { repository, selectRelease } from './apps/prototype/studio-update-release.mjs'
const platform = 'x86_64-unknown-linux-gnu'
const rows = Array.from({length: 250}, (_, i) => ({ num:'1.0.'+i, yanked:i % 2 === 1 }))
const releases = rows.map(({num}) => {
  const name = 'forgegentic-v'+num+'-'+platform+'.tar.gz'
  return { tag_name:'v'+num, assets:[{ name, digest:'sha256:'+'a'.repeat(64),
    browser_download_url:repository+'/releases/download/v'+num+'/'+name }] }
})
const start = performance.now()
for (let i=0; i<200; i++) assert.equal(selectRelease(rows,releases,platform,'1.0.0').version,'1.0.248')
const ms = performance.now()-start
console.log('FG3 200 stable selections over 250 releases',ms,'ms, limit 3000')
assert.ok(ms < 3000)
JS
