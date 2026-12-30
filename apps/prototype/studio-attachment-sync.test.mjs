import { designFile, readDesign, storeDesign } from './studio-design.mjs'
import { afterEach, expect, test, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { attachmentStore } from './studio-attachment-sync.mjs'
import { directory, saveFiles, discoveryFiles, syncSource } from './studio-files.mjs'

const roots=[]
const product={id:'p',repository:'https://github.com/example/project'}
async function temp(){
  const dir=await mkdtemp(join(tmpdir(),'fg-attachments-'))
  roots.push(dir)
  return dir
}
afterEach(async()=>{for(const dir of roots.splice(0)) await rm(dir,{recursive:true,force:true})})

test('new attachments precede history writes and two devices never reapprove or overwrite files',async()=>{
  const files=new Map()
  const connect=async()=>({put:async(k,b)=>files.set(k,b),get:async k=>files.get(k)})
  const first=await temp(),second=await temp()
  let state={products:[product],ideas:[]}
  const store={read:async()=>structuredClone(state),change:async fn=>{
    const copy=structuredClone(state)
    await fn(copy)
    expect(files.size).toBe(1)
    state=copy
  }}
  const draft={id:'one'}
  await saveFiles(first,draft,product,[{name:'a.txt',data:Buffer.from('hello').toString('base64')}])
  draft.productId=product.id
  const sender=attachmentStore(store,first,product.repository,()=>connect())
  await sender.change(s=>s.ideas.push(draft))
  const receiver=attachmentStore(store,second,product.repository,()=>connect())
  const idea=(await receiver.read()).ideas[0]
  const [input]=await discoveryFiles(second,idea,product)
  await receiver.settled()
  expect(await readFile(input.path,'utf8')).toBe('hello')
  expect(idea.sources).toEqual(draft.sources)
  await writeFile(input.path,'other')
  await expect(discoveryFiles(second,idea,product)).rejects.toThrow(/digest/)
  expect(await readFile(input.path,'utf8')).toBe('other')
  await rm(input.path)
  expect((await discoveryFiles(second,idea,product))[0].text).toBe('hello')
})

test('untrusted bytes, traversal and linked folders cannot write files',async()=>{
  const dir=await temp(),other=await temp(),idea={id:'one'}
  await saveFiles(dir,idea,product,[{name:'a.txt',data:'YQ=='}])
  const source=idea.sources[0]
  const remote={get:vi.fn(async()=>Buffer.from('x')),put:vi.fn()}
  await expect(syncSource(other,idea,product,{...source,submission:'../outside'},remote)).rejects.toThrow(/identity/)
  await expect(syncSource(other,idea,product,source,remote)).rejects.toThrow(/digest/)
  const folder=join(directory(other,idea,product),source.submission)
  await expect(readFile(join(folder,'0'))).rejects.toMatchObject({code:'ENOENT'})
  await rm(folder,{recursive:true})
  await symlink(dir,folder,'dir')
  await expect(syncSource(other,idea,product,source,remote)).rejects.toThrow(/Unsafe/)
  expect(remote.put).not.toHaveBeenCalled()
})

test('a failed upload cannot publish new attachment metadata',async()=>{
  const root=await temp()
  const state={products:[product],ideas:[]}
  const commit=vi.fn()
  const store={change:async fn=>{await fn(structuredClone(state));commit()}}
  const wrapped=attachmentStore(store,root,product.repository,async()=>({
    put:async()=>{throw Error('attachment storage unavailable')},
  }))
  const draft={id:'new',productId:product.id}
  await saveFiles(root,draft,product,[{name:'new.md',data:'YQ=='}])
  await expect(wrapped.change(next=>next.ideas.push(draft))).rejects.toThrow('attachment storage unavailable')
  expect(commit).not.toHaveBeenCalled()
})

test('two machines backfill generated revisions and recover approved HTML without changing history',async()=>{
  const first=await temp(),second=await temp()
  const idea={id:'r2',productId:product.id}
  const html='<html>Source review · Regentic</html>\n'
  const design=await storeDesign(first,idea,'generated','Generated design',html)
  const prior=await storeDesign(first,idea,'generated','Older','<html>Older</html>')
  idea.prototype={design,digest:'approved-pin',decision:{status:'approved'}}
  idea.discovery={result:{design}}
  idea.prototypeHistory=[{design:prior}]
  const state={products:[product],ideas:[idea]}
  const original=structuredClone(state)
  const files=new Map()
  const remote={putDesign:vi.fn(async(k,b)=>files.set(k,b)),getDesign:async k=>files.get(k)}
  const workspace=root=>attachmentStore({read:async()=>state},root,product.repository,async()=>remote)
  const sender=workspace(first)
  await sender.read()
  await sender.settled()
  expect(remote.putDesign).toHaveBeenCalledTimes(2)
  expect(files.get(design.sha256)).toEqual(Buffer.from(html))
  const receiver=workspace(second)
  await receiver.read()
  expect(await readDesign(second,idea,design)).toBe(html)
  await receiver.settled()
  expect(await readDesign(second,idea,prior)).toBe('<html>Older</html>')
  const path=designFile(second,idea,design)
  await rm(path)
  expect(await readDesign(second,idea,design)).toBe(html)
  await writeFile(path,'corrupt')
  await expect(receiver.syncFiles()).rejects.toThrow(/digest/)
  expect(await readFile(path,'utf8')).toBe('corrupt')
  await rm(path)
  files.set(design.sha256,Buffer.from('<html>other</html>'))
  await expect(readDesign(second,idea,design)).rejects.toThrow(/digest/)
  await expect(readFile(path)).rejects.toMatchObject({code:'ENOENT'})
  expect(state).toEqual(original)
})

test('a generated discovery is uploaded before history, with failures blocking the write',async()=>{
  const root=await temp(),idea={id:'one',productId:product.id}
  const design=await storeDesign(root,idea,'generated','Generated design','<main>New</main>')
  const state={products:[product],ideas:[idea]}
  const events=[]
  const store={change:async fn=>{await fn(structuredClone(state));events.push('history')}}
  const putDesign=vi.fn(async()=>events.push('upload')).mockRejectedValueOnce(Error('offline'))
  const wrapped=attachmentStore(store,root,product.repository,async()=>({putDesign}))
  const update=s=>{s.ideas[0].discovery={result:{design}}}
  await expect(wrapped.change(update)).rejects.toThrow(/offline/)
  expect(events).toEqual([])
  await wrapped.change(update)
  expect(events).toEqual(['upload','history'])
})

test('design recovery refuses linked folders and ignores other repositories',async()=>{
  const root=await temp(),other=await temp()
  const idea={id:'one',productId:product.id,prototype:{design:{kind:'generated',sha256:'a'.repeat(64)}}}
  const state={products:[product],ideas:[idea]}
  const connect=vi.fn(async()=>({}))
  await symlink(other,join(root,'designs'),'dir')
  const store={read:async()=>state}
  const foreign=attachmentStore(store,root,'https://github.com/example/other',connect)
  await foreign.read()
  await foreign.settled()
  expect(connect).not.toHaveBeenCalled()
  const own=attachmentStore(store,root,product.repository,connect)
  await expect(own.syncFiles()).rejects.toThrow(/Unsafe/)
})

test('backfill can recover the exact discovery bytes after local cache loss',async()=>{
  const {mkdir}=await import('node:fs/promises')
  const root=await temp(),idea={id:'one',productId:product.id}
  const html='<main>Original</main>'
  const design=await storeDesign(root,idea,'generated','Generated design',html)
  const path=designFile(root,idea,design)
  await rm(path)
  const runId='12345678-1234-1234-1234-123456789012'
  idea.discovery={runId,result:{design}}
  const dir=join(root,'discovery',runId,'state','task-0-attempt-1','tree')
  await mkdir(dir,{recursive:true})
  const identity=join(root,'discovery',runId,'workspace.json')
  await writeFile(identity,JSON.stringify({ideaId:idea.id,productId:idea.productId}))
  const draft=join(dir,'forgegentic-discovery.json')
  const remote={getDesign:async()=>undefined,putDesign:vi.fn()}
  const store={read:async()=>({products:[product],ideas:[idea]})}
  const workspace=attachmentStore(store,root,product.repository,async()=>remote)
  await writeFile(draft,JSON.stringify({designHtml:'<main>unapproved</main>'}))
  await expect(workspace.syncFiles()).rejects.toThrow(/missing/)
  expect(remote.putDesign).not.toHaveBeenCalled()
  await writeFile(draft,JSON.stringify({designHtml:html}))
  await writeFile(identity,JSON.stringify({ideaId:'other',productId:idea.productId}))
  await expect(workspace.syncFiles()).rejects.toThrow(/missing/)
  expect(remote.putDesign).not.toHaveBeenCalled()
  await writeFile(identity,JSON.stringify({ideaId:idea.id,productId:idea.productId}))
  await workspace.syncFiles()
  expect(remote.putDesign).toHaveBeenCalledWith(design.sha256,Buffer.from(html))
  expect(await readFile(path,'utf8')).toBe(html)
})
