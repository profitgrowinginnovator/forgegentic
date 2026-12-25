import { expect, test } from 'vitest'
import { ownerResponse } from './studio-extension-owner.mjs'

const selected = '/local/project'
const host = '127.0.0.1:37483'
const headers = {
  host, origin:'http://' + host, 'sec-fetch-site':'same-origin',
  'x-forgegentic-workspace':encodeURIComponent(selected), 'content-type':'application/json',
}
async function status(method, changes, body = '{}', workspace = selected) {
  const request = {
    method, headers:{ ...headers, ...changes },
    async *[Symbol.asyncIterator]() { yield Buffer.from(body) }
  }
  const result = {
    setHeader(){}, writeHead(code){ this.code = code; return this }, end(){},
  }
  await ownerResponse(request, result, workspace, '/missing/engine')
  return result.code
}

test('signed decision uploads require selected workspace and same-origin JSON', async () => {
  expect(await status('GET', {}, '', null)).toBe(403)
  expect(await status('GET', { 'x-forgegentic-workspace':'other' })).toBe(403)
  expect(await status('POST', { origin:undefined })).toBe(403)
  expect(await status('POST', { origin:'http://localhost:37483' })).toBe(403)
  expect(await status('POST', { 'sec-fetch-site':'cross-site' })).toBe(403)
  expect(await status('POST', { 'content-type':'text/plain' })).toBe(403)
  expect(await status('PUT', {})).toBe(405)
})

test('non-signatures and oversized uploads are rejected before invoking the engine', async () => {
  expect(await status('POST', {}, 'x'.repeat(2200001))).toBe(413)
  expect(await status('POST', {}, JSON.stringify({
    decision:'{}', signature:'-----BEGIN OPENSSH PRIVATE KEY-----'
  }))).toBe(400)
  expect(await status('POST', {}, JSON.stringify({
    decision:'{"schema":"forgegentic-plan-v1"}', signature:'-----BEGIN SSH SIGNATURE-----'
  }))).toBe(400)
})
