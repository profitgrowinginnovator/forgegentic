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
  const result = spawnSync('./engine/target/debug/forgegentic', {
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
