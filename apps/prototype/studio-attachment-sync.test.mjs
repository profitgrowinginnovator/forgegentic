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
