import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const url = new URL('/api/v1/evaluate', process.env.FORGEGENTIC_URL ?? 'http://127.0.0.1:5173')
const cases = JSON.parse(await readFile(new URL('../../../contracts/v1/cases.json', import.meta.url)))
for (const { name, request, response: expected, exitCode } of cases) {
  const response = await fetch(url, { method: 'POST', body: JSON.stringify(request) })
  assert.equal(response.status, exitCode === 0 ? 200 : 400, name)
  assert.deepEqual(await response.json(), expected, name)
}
for (const bytes of [Buffer.from('{'), Buffer.from([0xff])]) {
  const response = await fetch(url, { method: 'POST', body: bytes })
  assert.equal(response.status, 400)
  assert.deepEqual(await response.json(), { version: 1, error: { code: 'INVALID_JSON' } })
}
assert.equal((await fetch(url, { method: 'POST', body: ' '.repeat(65537) })).status, 413)
console.log('Bridge acceptance passed: golden snapshots, malformed inputs and request size limit.')
