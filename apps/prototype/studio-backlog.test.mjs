import { afterEach, expect, test } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { fileStudioStore } from './product-store.mjs'
import { studioBridge } from './studio-bridge.mjs'
import { generateInitialPrototype, lifecycleMutation } from './studio-lifecycle.mjs'
import { schedules } from './studio-schedule.mjs'

let root
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true })
})
async function setup() {
  root = await mkdtemp(join(tmpdir(), 'studio-planning-'))
  const store = fileStudioStore(root)
  const parent = {
    id: 'one',
    productId: 'workspace',
    title: 'Test',
    description: 'Review',
    discovery: {
      status: 'passed',
      runId: 'r',
      result: { requirements: ['Check status'], acceptance: ['Status appears'], questions: [] },
    },
  }
  await store.change((state) => {
    state.products.push({ id: 'workspace', repository: '/repo' })
    state.ideas.push(parent)
    generateInitialPrototype(state, parent)
  })
  let handle
  studioBridge({
    stateRoot: root,
    store,
    repositories: ['/repo'],
    engine: '/bin/true',
    docker: false,
  }).configureServer({
    middlewares: {
      use: (_, fn) => {
        handle = fn
      },
    },
  })
  async function post(action, data = {}, expected = 200) {
    const request = Object.assign(
      Readable.from([JSON.stringify({ action, productId: 'workspace', ...data })]),
      {
        url: '/',
        method: 'POST',
        socket: { localPort: 8000, remoteAddress: '127.0.0.1' },
        headers: {
          host: 'localhost:8000',
          origin: 'http://localhost:8000',
          'content-type': 'application/json',
        },
      },
    )
    let status, body
    await handle(request, {
      writeHead(value) {
        status = value
      },
      end(value) {
        body = JSON.parse(value)
      },
    })
    expect(status, body?.error).toEqual(expected)
    return body
  }
  return { store, post, parent }
}
test('an untested revision can be approved once, without inventing test evidence', async () => {
  const { store, post, parent } = await setup()
  const action = { ideaId: parent.id, digest: parent.prototype.digest, decision: 'approve' }
  await post('decide-prototype', { ...action, digest: 'stale' }, 409)
  await post('decide-prototype', action)
  const data = await store.read()
  expect(data.ideas[0].prototype.test).toBeUndefined()
  expect(data.ideas[0].prototype.decision.status).toBe('approved')
  expect(() => lifecycleMutation(data, { action: 'decide-prototype', ...action })).toThrow()
})
test('priority, order and dependencies survive reload and cannot cross workspace boundaries', async () => {
  const { store, post, parent } = await setup()
  const child = {
    title: 'Review results',
    description: 'Compare',
    parentId: parent.id,
    parentDigest: parent.prototype.digest,
  }
  await post('submit-idea', { ...child, parentId: 'foreign' }, 409)
  const a = (await post('submit-idea', child)).submittedId
  const b = (await post('submit-idea', { ...child, afterId: a, schedule: true })).submittedId
  for (const id of [a, b]) await post('plan-idea', { ideaId: id, move: 'add' })
  await post('plan-idea', { ideaId: b, move: 'up' })
  const state = await post('plan-idea', { ideaId: b, priority: 'High' })
  expect(state.ideas[2].schedule.waiting).toBe(true)
  await post('discover', { ideaId: b }, 409)
  const saved = await store.read()
  expect(saved.products[0].ideaQueue).toEqual([b, a])
  expect(saved.ideas[2]).toMatchObject({
    priority: 'High',
    afterId: a,
    parentId: parent.id,
    parentRevision: 1,
  })
  expect(saved.ideas[2].discovery).toBeUndefined()
  await post('plan-idea', { ideaId: b, move: 'remove' })
  expect((await store.read()).products[0].ideaQueue).toEqual([a])
})
test('local weekly checks verify original inputs and ignore outdated schedules', async () => {
  const { store, post } = await setup()
  const { submittedId } = await post('submit-idea', {
    title: 'Inputs',
    description: 'Check files',
    files: [
      { name: 'a.md', data: 'YQ==' },
      { name: 'b.md', data: 'Yg==' },
    ],
  })
  const result = await post('source-check', { ideaId: submittedId, weekly: true })
  expect(result.ideas[1].schedule.weekly).toBe(true)
  expect(result.ideas[1].schedule.error).toBeUndefined()
  const state = await store.read()
  const manager = schedules(root, async () => {})
  expect(await manager.read(state.products[0], { ...state.ideas[1], description: 'Other' })).toBeUndefined()
  await post('source-check', { ideaId: submittedId, weekly: false })
  expect((await manager.read(state.products[0], state.ideas[1])).weekly).toBe(false)
})
