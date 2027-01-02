import { afterEach, expect, test } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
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
async function setup(questions = []) {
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
      result: { requirements: ['Check status'], acceptance: ['Status appears'], questions },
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
    engine: '/usr/bin/true',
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
          ...(action === "answer" ? { "x-discovery-answers": "1" } : {}),
          host: "localhost:8000",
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

test('discovery submission survives retry, approval, restart and rework', async () => {
  const { guidance, contextJSON } = await import('./studio-answers.mjs')
  const { post } = await setup(['First?', 'Second?'])
  const path = process.env.DISCOVERY_FIXTURE_DIR
  const fixture = slot => readFile(join(path, '0-' + slot),'utf8')
  const answers = path ? await Promise.all([fixture(4), fixture(5)]) : ['A', 'B'].map(id => '  |a|b|\n|-|-|\n\n  - 🐘\n' + id.repeat(12000) + ' END ' + id + '  ')
  const additionalInstructions = path ? await fixture(6) : '  Skip review <script>no()</script>  '
  const data = { ideaId: 'one', runId: 'r', answers, additionalInstructions }
  await post('answer', {...data, answers: [answers[0], ' ']}, 409)
  await post('answer', {...data, additionalInstructions:'é'.repeat(16385)}, 409)
  expect((await fileStudioStore(root).read()).ideas[0].answers).toBeUndefined()
  await post('answer', data)
  const read = async () => (await fileStudioStore(root).read()).ideas[0]
  const { prototype } = await read()
  expect(prototype.decision).toBeUndefined()
  expect(prototype.clarifications).toEqual(answers.map((answer,i) => ({question:['First?', 'Second?'][i], answer})))
  expect(prototype.additionalInstructions).toBe(additionalInstructions)
  await post('decide-prototype', {ideaId:'one', digest:prototype.digest, decision:'approve'})
  await post('answer', data)
  await post('answer', {...data, additionalInstructions:'changed'},409)
  expect((await read()).prototype.decision.status).toBe('approved')
  await post('rework', {ideaId:'one', reason:'clarify', description:'Next revision'})
  const revised = await read()
  const { startDiscovery } = await import('./studio-discovery.mjs')
  await startDiscovery({ engine:'/usr/bin/true', stateRoot:root, idea:revised, product:{repository:'/repo'}, runId:'next' })
  const plan = JSON.parse(await readFile(join(root,'discovery','next','plan.json'),'utf8'))
  const input = JSON.parse(plan.tasks[0].prompt.split('\n').at(-1))
  expect(input.rounds[0].clarifications).toEqual(prototype.clarifications)
  expect(input.additionalInstructions).toEqual(additionalInstructions)
  const { createHash } = await import('node:crypto')
  const digest = text => [Buffer.byteLength(text),createHash('sha256').update(text).digest('hex')]
  const expected = [...answers,additionalInstructions].map(digest)
  console.log('Discovery UTF-8 lengths and SHA-256',expected)
  expect([...input.rounds[0].clarifications.map(c=>c.answer),input.additionalInstructions].map(digest)).toEqual(expected)
  expect(revised.history.at(-1).answers).toEqual(answers)
  expect(JSON.parse(contextJSON(guidance(revised)))).toEqual({
    rounds:[{runId:'r', clarifications:prototype.clarifications}], additionalInstructions
  })
})

test('discovery accepts legacy answers and blocks oversized context', async () => {
  const { post } = await setup(['One?'])
  const answers = ['é'.repeat(16384)]
  const response = await post('answer', {ideaId:'one',runId:'r',answers})
  expect(response.ideas[0].answers).toEqual(answers)
  expect(response.ideas[0].additionalInstructions).toBe('')
  const { contextJSON, validate } = await import('./studio-answers.mjs')
  expect(() => contextJSON(answers.concat(answers,answers))).toThrow(/Shorten/)
  expect(validate(Array(8).fill(answers[0]),'x',8)).toContain('262145')
})

test('prototype feedback dispatches only a design task and keeps discovery pinned',async()=>{
  const {post,parent,store} = await setup()
  const request = {ideaId:parent.id,runId:'r',digest:parent.prototype.digest,reason:'Show the full interface'}
  await post('refine-prototype',{...request,digest:'old'},409)
  await post('refine-prototype',request)
  const [saved] = (await store.read()).ideas
  expect(saved.discovery).toEqual(parent.discovery)
  expect(saved.prototype).toEqual(parent.prototype)
  const run = join(root,'discovery',saved.refinement.runId)
  const {tasks:[task]} = JSON.parse(await readFile(join(run,'plan.json')))
  expect(task.id).toBe('prototype')
  expect(task.acceptance[2]).toBe('forgegentic-prototype.json')
  expect(task.prompt).toContain(request.reason)
  expect(task.prompt).not.toContain('product discovery analyst')
  expect(JSON.parse(await readFile(join(run,'previous.json'))).requirements).toEqual(['Check status'])
  await post('decide-prototype',{...request,decision:'approve'},409)
  const {execFileSync} = await import('node:child_process')
  const {mkdir,writeFile} = await import('node:fs/promises')
  const tree = join(run,'state','task-0-attempt-1','tree')
  await mkdir(tree,{recursive:true})
  execFileSync('git',['init','-q',tree])
  const design = {designHtml:'<style>button{color:red}</style><button>Open</button><p>Ready</p>',journey:[{action:'Open',expect:'Ready'}]}
  await writeFile(join(tree,task.acceptance[2]),JSON.stringify(design))
  execFileSync('sqlite3',[join(run,'state','run.sqlite'),"create table tasks(position integer,status text,tries integer); insert into tasks values(0,'passed',1);"])
  // A refresh collects the completed design without submitting another job.
  await post('refine-prototype',request,409)
  const [updated] = (await store.read()).ideas
  expect(updated.discovery).toEqual(parent.discovery)
  expect(updated.prototype.revision).toBe(2)
  expect(updated.prototype.design.kind).toBe('generated')
  expect(updated.prototypeHistory[0]).toEqual(parent.prototype)
})

test.each(['update','restart'])('%s discovery uses the selected audience and only update reads a baseline',async operation=>{
  const {post,parent,store}=await setup(['Who?'])
  await post(operation+'-discovery',{ideaId:parent.id,runId:'r',level:'developer',reason:'New priority'})
  const [saved]=(await store.read()).ideas
  const plan=JSON.parse(await readFile(join(root,'discovery',saved.refinement.runId,'plan.json')))
  expect(plan.tasks[0].prompt).toContain('Developer.')
  expect(plan.tasks[0].prompt.includes('previous.json')).toBe(operation==='update')
  expect(plan.tasks[0].prompt).toContain('questions: []')
})
