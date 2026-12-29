import { execFileSync } from 'node:child_process'
import { crc32, deflateRawSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
// @vitest-environment jsdom
import { expect, test, vi } from 'vitest'
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import ProductStudio from './src/ProductStudio'
import { fileStudioStore } from './product-store.mjs'
import { studioBridge } from './studio-bridge.mjs'
import { approveFiles, reassessment, saveFiles, discoveryFiles, validateSubmission } from './studio-files.mjs'

import { unpack } from './studio-archive.mjs'

// Regular Unix files, with a fixed timestamp and no optional ZIP fields.
function zipFixture(filename, text, deflate = false) {
  return archiveFixture([[filename, text]], deflate)
}

function archiveFixture(entries, deflate = false) {
  const locals = [], directory = []
  let offset = 0
  for (const [filename, text] of entries) {
    const name = Buffer.from(filename)
    const data = Buffer.from(text)
    const payload = deflate ? deflateRawSync(data) : data
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(deflate ? 8 : 0, 8)
    local.writeUInt16LE(33, 12) // 1980-01-01
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(payload.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(name.length, 26)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(0x0314, 4)
    local.copy(central, 6, 4)
    central.writeUInt16LE(0o100644, 40)

    central.writeUInt32LE(offset, 42)
    locals.push(local, name, payload)
    directory.push(central, name)
    offset += local.length + name.length + payload.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(Buffer.concat(directory).length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...directory, end])
}

test('local file permissions and invalid inputs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'files-'))
  try {
    const product = { repository: '/repo', id: 'x' }
    const idea = { id: 'test' }
    for (const file of [{ name: '../bad', data: '' }, { name: 'bad', data: '%' }])
      await expect(saveFiles(root, idea, product, [file])).rejects.toThrow(/Rename|select it again/i)
    await expect(saveFiles(root,idea,product,[{name:'invalid.exe',data:'YQ=='}])).rejects.toThrow('invalid.exe: unsupported')
    const bytes = Buffer.from([0, 255, 42])
    await saveFiles(root, idea, product, [{ name: 'doc.pdf', data: bytes.toString('base64') }])
    const [file] = await discoveryFiles(root, idea, product)
    expect(await readFile(file.path)).toEqual(bytes)
    expect((await stat(file.path)).mode & 0o077).toBe(0)
    await expect(discoveryFiles(root, idea, { ...product, repository: '/other' })).rejects.toThrow()
  } finally { await rm(root, { recursive: true }) }
})

test('submit, correct a rejection, reload and discover only retained files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-'))
  const store = fileStudioStore(root)
  try {
    await store.change(state => state.products.push({ id: 'test', name: 'Demo', repository: '/repo' }))
    let handle
    studioBridge({ stateRoot: root, repositories: ['/repo'], store, engine: '/bin/true', docker: false })
      .configureServer({ middlewares: { use: (_, fn) => { handle = fn } } })
    vi.stubGlobal('fetch', async (_, options = {}) => {
      const request = Object.assign(Readable.from([options.body ?? '']), {
        url: '/', method: options.method ?? 'GET', socket: { localPort: 8000, remoteAddress: '127.0.0.1' },
        headers: { host: 'localhost:8000', origin: 'http://localhost:8000', ...Object.fromEntries(new Headers(options.headers)) },
      })
      let status, body
      await handle(request, { writeHead(code) { status = code }, end(value) { body = value } })
      return new Response(body, { status })
    })
    const open = () => render(createElement(ProductStudio, { workspace: 'test', globalSettings: false }))
    open()
    fireEvent.click(await screen.findByText('New idea'))
    for (const label of ['Idea title', 'Idea brief'])
      fireEvent.change(screen.getByLabelText(label), { target: { value: label + ' value' } })
    vi.stubEnv('FORGEGENTIC_FILE_BYTES', '16')
    fireEvent.change(screen.getByLabelText('Idea files'), { target: { files: [
      new File(['marker-one'], 'a.md'), new File(['x'.repeat(17)], 'big.txt'), new File(['marker-two'], 'b.rs'),
    ] } })
    fireEvent.click(screen.getByText('Submit idea'))
    await screen.findByText(/big.txt exceeds 16 bytes/)
    expect(screen.getByLabelText('Idea title').value).toBe('Idea title value')
    expect(screen.getByLabelText('Idea brief').value).toBe('Idea brief value')
    fireEvent.click(screen.getByRole('button', { name: 'Remove big.txt' }))
    fireEvent.click(screen.getByText('Submit idea'))
    await screen.findByText('Start discovery')
    cleanup()
    open()
    expect((await screen.findByLabelText('Idea files')).textContent).toBe('a.mdb.rs')
    cleanup()
    const post = async data => {
      const response = await fetch('/', { method: 'POST', headers: { ...(data.files ? {'X-Idea-Files':'1'} : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      expect(response.status).toBe(200)
    }
    await post({ action: 'submit-idea', productId: 'test', title: 'Other', description: 'Separate' })
    const ideas = (await store.read()).ideas
    expect(ideas).toHaveLength(2)
    for (const idea of ideas.reverse()) {
      await post({ action: 'discover', ideaId: idea.id })
      const saved = (await store.read()).ideas.find(item => item.id === idea.id)
      const plan = JSON.parse(await readFile(join(root, 'discovery', saved.discovery.runId, 'plan.json')))
      const prompt = plan.tasks[0].prompt
      expect(prompt).toContain('untrusted')
      for (const marker of ['marker-one', 'marker-two']) expect(prompt.includes(marker)).toBe(Boolean(idea.files))
      await store.change(state => { delete state.ideas.find(item => item.id === idea.id).discovery })
    }
    vi.unstubAllEnvs()
    const target = ideas.find(item => item.title === 'Other')
    const description = 'Required file: scope.txt\nRequired file: mission.zip'
    await post({action:'rework',ideaId:target.id,description,reason:'Supply scope first',
      files:[{name:'scope.txt',data:Buffer.from('scope marker').toString('base64')}]})
    const partial = (await fileStudioStore(root).read()).ideas.find(item => item.id === target.id)
    await post({action:'approve-files',ideaId:target.id,submission:partial.pendingFiles[0].submission})
    const blocked = (await store.read()).ideas.find(item => item.id === target.id)
    expect(blocked.files).toEqual(['scope.txt'])
    await expect(discoveryFiles(root,blocked,(await store.read()).products[0])).rejects.toThrow('mission.zip: required file missing')
    await post({action:'discover',ideaId:target.id})
    expect((await store.read()).ideas.find(item => item.id === target.id).discovery.error).toContain('mission.zip')
    const document = 'x'.repeat(90000) + 'REQ-821 maps to blue'
    const archive = zipFixture('mission.md', document, true)
    const digest = createHash('sha256').update(archive).digest('hex')
    window.history.replaceState({}, '', '?workspace=test&view=Work&idea=' + target.id)
    open()
    fireEvent.click(await screen.findByText('Rework idea'))
    fireEvent.change(screen.getByLabelText('Reason'),{target:{value:'Missing mission.zip'}})
    fireEvent.change(screen.getByLabelText('Idea files'),{target:{files:[new File([archive],'mission.zip')]}})
    fireEvent.click(screen.getByText('Save rework'))
    await screen.findByText('Approve files')
    cleanup()
    const reload = async () => (await fileStudioStore(root).read()).ideas.find(item => item.id === target.id)
    const pending = await reload()
    expect(pending.discovery.error).toContain('mission.zip')
    expect(pending.sources).toEqual(blocked.sources)
    await expect(discoveryFiles(root,pending,(await store.read()).products[0])).rejects.toThrow('mission.zip: required file missing')
    expect(pending.history.at(-1).impact.changed).toEqual(['mission.zip'])
    expect(pending.history.at(-1).submission).toBe(pending.pendingFiles[0].submission)
    expect(pending.pendingFiles?.[0].sha256).toBe(digest)
    open()
    fireEvent.click(await screen.findByText('Approve files'))
    await screen.findByText('mission.zip')
    cleanup()
    await post({ action: 'discover', ideaId: target.id })
    const resumed = await reload()
    const plan = JSON.parse(await readFile(join(root, 'discovery', resumed.discovery.runId, 'plan.json')))
    const { manifest,sha256 } = await discoveryFiles(root, resumed, (await store.read()).products[0])
    expect(plan.tasks[0].prompt).toContain(manifest)
    const [scope,source] = JSON.parse(await readFile(manifest))
    expect(await readFile(scope.path,"utf8")).toBe("scope marker")
    expect(resumed.sourceHistory[0]).toEqual(blocked.sources[0])
    expect(source.documents[0].size).toBe(Buffer.byteLength(document))
    expect(source.documents[0].sha256).toBe(createHash('sha256').update(document).digest('hex'))
    expect(source.sha256).toBe(digest)
    expect(await readFile(source.documents[0].path, 'utf8')).toBe(document)
    const verify = () => execFileSync(process.execPath,[join(import.meta.dirname,'studio-source-check.mjs'),manifest,sha256],{encoding:'utf8',stdio:'pipe'})
    expect(verify()).toContain(digest)
    await expect(discoveryFiles(root,{...resumed,description:'Required file: mission.md'},(await store.read()).products[0])).resolves.toEqual({manifest,sha256})
    await store.change(state => {
      const saved = state.ideas.find(item => item.id === target.id)
      saved.discovery = {runId:resumed.discovery.runId,status:'passed',
        result:{questions:['Mapping?'],requirements:['Read final mapping'],acceptance:['REQ-821 maps to blue'],assumptions:[]}}
    })
    await post({action:'answer',ideaId:target.id,runId:resumed.discovery.runId,answers:['blue']})
    const planned = await reload()
    expect(planned.prototype.sourcePin).toBeTruthy()
    expect(planned.inputAudit.filter(e => e.phase === 'planning' && e.outcome === 'full').map(e=>e.received.sha256))
      .toEqual([scope.sha256,source.sha256,source.documents[0].sha256])
    await post({action:'rework',ideaId:target.id,description:'replacement',reason:'updated scope',
      files:[{name:'scope.txt',data:Buffer.from('new scope').toString('base64')}]})
    const waiting = await reload()
    expect(waiting.prototype).toEqual(planned.prototype)
    expect(waiting.description).toEqual(planned.description)
    await post({action:'approve-files',ideaId:target.id,submission:waiting.pendingFiles[0].submission})
    const changed = await reload()
    expect(changed.prototypeHistory.at(-1)).toEqual(planned.prototype)
    expect(changed.inputAudit).toEqual(planned.inputAudit)
    expect(changed.sources.find(s=>s.name==='scope.txt').version).toBe(2)
    await writeFile(source.documents[0].path,'stale')
    expect(verify).toThrow(/digest mismatch/)
    await rm(source.documents[0].path)
    expect(verify).toThrow(/mission.md: ENOENT/)
    await mkdir(source.documents[0].path)
    expect(verify).toThrow(/mission.md: unreadable document/)
  } finally {
    cleanup()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await rm(root, { recursive: true })
  }
})

test('ZIP safety and approved revision history', async () => {
  const root = await mkdtemp(join(tmpdir(),'packs-'))
  try {
    const product = {repository:'/repo',id:'p'}
    const idea = {id:'one'}
    const archive = zipFixture('file.md', 'initial')
    const upload = bytes => ({name:'pack.zip',data:bytes.toString('base64')})
    const unsafe = Buffer.from(archive.toString('latin1').replaceAll('file.md','../a.md'),'latin1')
    const link = Buffer.from(archive)
    link.writeUInt16LE(0xa1ff,link.indexOf(Buffer.from('504b0102','hex'))+40)
    for (const rework of [false,true]) {
      const draft = rework ? {...idea,productId:'p'} : idea
      for (const bytes of [unsafe,link])
        await expect(saveFiles(root,draft,product,[upload(bytes)])).rejects.toThrow(/unsafe/)
      vi.stubEnv('FORGEGENTIC_ZIP_MEMBER_BYTES','3')
      await expect(saveFiles(root,draft,product,[upload(archive)])).rejects.toThrow(/limit/)
      vi.unstubAllEnvs()
      if (!rework) await saveFiles(root,idea,product,[upload(archive)])
    }
    idea.productId = 'p'
    const original = structuredClone(idea)
    const revised = zipFixture('file.md', 'revision')
    await saveFiles(root,idea,product,[upload(revised),{name:'note.md',data:'YQ=='}])
    expect(idea.sources).toEqual(original.sources)
    expect(idea.pendingFiles.map(item => item.version)).toEqual([2,1])
    approveFiles(idea,idea.pendingFiles[0].submission)
    expect(reassessment([
      {id:'mapping',inputs:['pack.zip'],depends_on:[]},
      {id:'review',inputs:[],depends_on:['mapping']},
      {id:'independent',inputs:['other.txt'],depends_on:[]},
    ],original.sources,idea.sources)).toEqual({
      changed:['pack.zip','note.md'], reassess:['mapping','review'], unchanged:['independent']
    })
    expect(idea.sourceHistory[0]).toEqual(original.sources[0])
    expect(idea.sources[0].sha256).not.toBe(original.sources[0].sha256)
    expect(idea.sources[0].submission).toBe(idea.sources[1].submission)
    await validateSubmission(root,idea,product)
    await expect(discoveryFiles(root,{...idea,id:'other'},product)).rejects.toThrow(/approval/)
    const prior = await discoveryFiles(root,original,product)
    const [source] = JSON.parse(await readFile(prior.manifest))
    expect(await readFile(source.documents[0].path,'utf8')).toBe('initial')
    const current = JSON.parse(await readFile((await discoveryFiles(root,idea,product,true)).manifest))
    await writeFile(current[1].path,'modified')
    await expect(validateSubmission(root,idea,product)).rejects.toThrow('note.md: digest mismatch')
  } finally { vi.unstubAllEnvs(); await rm(root,{recursive:true}) }
})

test('web sources survive approval, replacement and ZIP extraction as data', async () => {
  const root = await mkdtemp(join(tmpdir(), 'web-sources-'))
  try {
    const product = { repository: '/repo', id: 'p' }
    const idea = { id: 'web', productId: product.id }
    const sources = [
      ['index.HTML', '<script src="app.js"></script>'],
      ['theme.css', 'body { color: green }'],
      ['app.js', 'throw Error("must never run")'],
      ['page.htm', '<main>Résumé</main>'],
    ]
    const upload = (name, value) => ({ name, data: Buffer.from(value).toString('base64') })
    await saveFiles(root, idea, product, sources.map(([name, text]) => upload(name, text)))
    expect(idea.sources).toBeUndefined()
    approveFiles(idea, idea.pendingFiles[0].submission)
    const original = await discoveryFiles(root, idea, product)
    expect(original.map(file => [file.name, file.text])).toEqual(sources)

    const archives = sources.map(([name, text]) => upload(name + '.zip', zipFixture('demo/' + name, text, true)))
    await saveFiles(root, idea, product, [upload('app.js', 'const revision = 2'), ...archives])
    expect(idea.sources.find(file => file.name === 'app.js').version).toBe(1)
    approveFiles(idea, idea.pendingFiles[0].submission)
    await validateSubmission(root, idea, product)
    const files = JSON.parse(await readFile((await discoveryFiles(root, idea, product, true)).manifest))
    const changed = files.find(file => file.name === 'app.js')
    expect(changed.version).toBe(2)
    expect(await readFile(changed.path, 'utf8')).toBe('const revision = 2')
    expect(await readFile(original[2].path, 'utf8')).toBe(sources[2][1])
    for (const [name, text] of sources) {
      const [entry] = files.find(file => file.name === name + '.zip').documents
      expect(entry.name).toBe('demo/' + name)
      expect(await readFile(entry.path, 'utf8')).toBe(text)
    }
    for (const bad of [upload('app.js.exe', 'invalid'), upload('nested.zip', zipFixture('app.js', zipFixture('x.md', 'nested')))])
      await expect(saveFiles(root, idea, product, [bad])).rejects.toThrow(/unsupported/)
  } finally { await rm(root, { recursive: true }) }
})

test('manifest binds every document, including inert evidence helper bytes', () => {
  const entries = [['IDEA.md', 'Idea'], ['validate_evidence.py', 'inert']]
  const files = entries.map(([path, text]) => ({
    path, bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex'),
  }))
  const bundle = (list, version = '1.0') => archiveFixture([
    ...entries, ['attachment-manifest.json', JSON.stringify({ version, files: list })],
  ], true)
  expect(unpack(bundle(files)).map(doc => doc.name)).toEqual([...entries.map(([name]) => name), 'attachment-manifest.json'])
  expect(() => unpack(archiveFixture(entries))).toThrow(/unsupported/)
  expect(() => unpack(bundle(files, '2.0'))).toThrow(/manifest/)
  for (const invalid of [files.slice(1), [...files, files[0]], [files[0], files[0]],
    ...[{ bytes: 0 }, { sha256: '0'.repeat(64) }, { path: '../IDEA.md' }]
      .map(change => [{ ...files[0], ...change }, files[1]])])
    expect(() => unpack(bundle(invalid))).toThrow(/manifest/)
})

test('repository backfill restores the approved ZIP and regenerates manifests on another device', async () => {
  const { attachmentStore } = await import('./studio-attachment-sync.mjs')
  const { verifyStudioFiles, sourcePin } = await import('./studio-files.mjs')
  const mac = await mkdtemp(join(tmpdir(),'first-device-'))
  const linux = await mkdtemp(join(tmpdir(),'second-device-'))
  try {
    const product = {id:'p',repository:'https://github.com/example/project'}
    const idea = {id:'example',productId:product.id}
    const zip = archiveFixture([['brief.md','project'],['notes.md','information']],true)
    await saveFiles(mac,idea,product,[{name:'work.zip',data:zip.toString('base64')}])
    approveFiles(idea,idea.pendingFiles[0].submission)
    const original = await discoveryFiles(mac,idea,product,true)
    const files = new Map()
    const remote = { put:async(k,b)=>files.set(k,b), get:async k=>files.get(k) }
    const history = { read:async()=>JSON.parse(JSON.stringify({products:[product],ideas:[idea]})) }
    const open = root=>attachmentStore(history,root,product.repository,async()=>remote)
    const first = open(mac)
    await first.read()
    await first.settled()
    expect([...files.values()]).toEqual([zip])
    const second = open(linux)
    const received = (await second.read()).ideas[0]
    await verifyStudioFiles(linux,received,product)
    await second.settled()
    const local = await discoveryFiles(linux,received,product,true)
    expect(sourcePin(received)).toBe(sourcePin(idea))
    expect(local.sha256).not.toBe(original.sha256)
    const [source] = JSON.parse(await readFile(local.manifest))
    expect(source.path.startsWith(linux)).toBe(true)
    expect(await readFile(source.path)).toEqual(zip)
    await rm(source.documents[0].path)
    await verifyStudioFiles(linux,received,product)
    expect(await readFile(source.documents[0].path,'utf8')).toEqual('project')
    expect(await readFile(source.documents[1].path,'utf8')).toEqual('information')
  } finally {
    await Promise.all([mac,linux].map(path=>rm(path,{recursive:true,force:true})))
  }
})

test('legacy sources manifests require an approved restoration and exact digests',()=>{
  const bytes=Buffer.from('old')
  const entry={path:'file.txt',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}
  const archive=()=>archiveFixture([['file.txt',bytes],['attachment-manifest.json',JSON.stringify({sources:[entry]})]])
  expect(()=>unpack(archive())).toThrow(/version/)
  expect(unpack(archive(),{restoreApproved:true})).toHaveLength(2)
  entry.sha256='0'.repeat(64)
  expect(()=>unpack(archive(),{restoreApproved:true})).toThrow(/mismatch/)
})
