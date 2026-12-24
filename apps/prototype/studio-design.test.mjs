import { expect, test } from 'vitest'
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { fileStudioStore } from './product-store.mjs'
import { studioBridge } from './studio-bridge.mjs'
import { generateInitialPrototype, lifecycleMutation } from './studio-lifecycle.mjs'
import { validateDraft } from './studio-generated-preview.mjs'
import { designFile, entryPoint, readDesign, suppliedDesign, storeDesign } from './studio-design.mjs'
import { saveFiles, approveFiles } from './studio-files.mjs'
import { validateDiscovery } from './studio-verify.mjs'

const html = '<main><style>button{color:teal}</style><button onclick="this.textContent=1">Try demo</button></main>'
const discovery = () => ({status:'passed',runId:'abcde123-1234-1234-1234-123456789abc',result:{
  requirements:['Demo'],assumptions:[],acceptance:['Demo works'],questions:['Scope?'],
  screens:[{title:'Welcome',detail:'Example',actions:[{label:'Open',next:1}]},{title:'Done',detail:'End',actions:[]}],
}})
const setup = () => ({id:'example',productId:'p',title:'Browser app',description:'Show a prototype',answers:['Demo'],discovery:discovery()})
const product = { id:'p', repository:'/repo', name:'Example' }
const temp = async fn => {
  const root = await mkdtemp(join(tmpdir(),'fg-design-'))
  try { await fn(root) } finally { await rm(root,{recursive:true,force:true}) }
}

test('prefer a connected prototype and embed only assets from its own archive', () => temp(async root => {
  const file = (name,content,source='pack.zip') => ({name,source,read:async()=>Buffer.from(content)})
  const files = [file('index.html','unrelated'),file('screens/1.html','reference'),
    file('prototype/index.html','<html><link href="a.css"><main>Demo</main><script src="actions.js"></script></html>'),
    file('prototype/a.css','body { color: teal }'),file('prototype/actions.js','throw Error("source only")'),
    file('prototype/actions.js','wrong','other.zip')]
  const idea = setup()
  const design = await suppliedDesign(root,idea,files)
  expect(design.name).toBe('prototype/index.html')
  const text = await readDesign(root,idea,design)
  expect(text).toContain('<style>body { color: teal }</style>')
  expect(text).toContain('<script>throw Error("source only")</script>')
  expect(text).not.toContain('wrong')
  expect(entryPoint([...files,files[2]])).toBeUndefined()
}))

test('generated visual designs stay local and change the frozen revision', () => temp(async root => {
  const idea = setup()
  const result = idea.discovery.result
  const journey = [{action:'Try demo',expect:'1'}]
  validateDiscovery({...result,designHtml:html,journey},true)
  expect(()=>validateDiscovery({...result,designHtml:'<script>alert(1)</script>'})).toThrow()
  expect(()=>validateDiscovery({...result,journey:[{script:'invalid'}]})).toThrow()
  result.design = await storeDesign(root,idea,'generated','Generated design',html)
  result.journey = journey
  const state = { products:[product],ideas:[idea] }
  generateInitialPrototype(state,idea)
  const draft = idea.prototype
  expect(draft.artifact.kind).toBe('design')
  expect(JSON.stringify(state)).not.toContain('<main>')
  validateDraft(idea.id,draft)
  lifecycleMutation(state,{action:'test-prototype',ideaId:idea.id,digest:draft.digest,checked:[0]})
  expect(draft.test.digest).toBe(draft.digest)
  draft.design.sha256 = 'c'.repeat(64)
  expect(()=>validateDraft(idea.id,draft)).toThrow()
}))

test('an undecided draft upgrades once, requires current bytes and never starts a build', () => temp(async root => {
  const idea = setup()
  await saveFiles(root,idea,product,[{name:'prototype.html',data:Buffer.from(html).toString('base64')}])
  approveFiles(idea,idea.pendingFiles[0].submission)
  const dir = join(root,'discovery',idea.discovery.runId)
  await mkdir(dir,{recursive:true})
  await writeFile(join(dir,'workspace.json'),JSON.stringify({ideaId:idea.id,productId:idea.productId}))
  const store = fileStudioStore(root)
  await store.change(state=>{state.products.push(product);state.ideas.push(idea);generateInitialPrototype(state,idea)})
  let handle
  studioBridge({stateRoot:root,store,repositories:['/repo'],engine:'/bin/true',docker:false})
    .configureServer({middlewares:{use:(_,fn)=>{handle=fn}}})
  async function send(data) {
    const request=Object.assign(Readable.from([data?JSON.stringify(data):'']),{
      url:'/',method:data?'POST':'GET',socket:{localPort:8000,remoteAddress:'127.0.0.1'},
      headers:{host:'localhost:8000',origin:'http://localhost:8000','content-type':'application/json'},
    })
    let status, body
    await handle(request,{writeHead(code){status=code},end(text){body=JSON.parse(text)}})
    return {status,body}
  }
  const draft=(await send()).body.ideas[0].prototype
  expect(draft.revision).toBe(2)
  expect(draft.design.kind).toBe('supplied')
  expect(draft.decision).toBeUndefined()
  expect((await send()).body.ideas[0].prototype.revision).toBe(2)
  const read={action:'read-design',ideaId:idea.id,digest:draft.digest}
  expect((await send(read)).body.html).toBe(html)
  expect((await send({...read,digest:idea.prototype.digest})).status).toBe(409)
  expect(await readFile(join(root,'studio.json'),'utf8')).not.toContain('<main>')
  await writeFile(designFile(root,idea,draft.design),'changed')
  expect((await send(read)).status).toBe(409)
  expect((await send({...read,action:'decide-prototype',decision:'approve'})).status).toBe(409)
  expect((await store.read()).ideas[0].prototype.decision).toBeUndefined()
}))

test('screenshot evidence must match the attempt, commit and approval', () => temp(async root => {
  const {browserReview} = await import('./studio-design.mjs')
  const entry = {dir:root,evidence:root}
  const commit = 'd'.repeat(40)
  const draft = {digest:'revision',design:{sha256:'a'.repeat(64)}}
  const attempt = join(root,'task-0-attempt-1')
  await mkdir(attempt)
  await writeFile(join(attempt,'snapshot.json'),JSON.stringify({commit}))
  const view = {steps:[],reference:'/9j/',actual:'https://invalid.example/'}
  await writeFile(join(root,'ux-'+commit+'.json'),JSON.stringify({
    revision:draft.digest, design:draft.design, passed:false,views:[view,view],findings:['390px: overflow']
  }))
  const current = {attempt:1,status:'failed'}
  const evidence = await browserReview(entry,current,draft)
  expect(evidence.views[0].actual).toBeUndefined()
  expect(evidence.views[1].reference).toBe('/9j/')
  expect(await browserReview(entry,{...current,commit:'e'.repeat(40)},draft)).toBeUndefined()
  expect(await browserReview(entry,current,{...draft,digest:'other'})).toBeUndefined()
}))
