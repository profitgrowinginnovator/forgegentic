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
import { saveFiles, discoveryFiles } from './studio-files.mjs'

test('local file permissions and invalid inputs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'files-'))
  try {
    const product = { repository: '/repo', id: 'x' }
    const idea = { id: 'test' }
    for (const file of [{ name: '../bad', data: '' }, { name: 'bad', data: '%' }])
      await expect(saveFiles(root, idea, product, [file])).rejects.toThrow(/Rename|select it again/i)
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
      const response = await fetch('/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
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
  } finally {
    cleanup()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await rm(root, { recursive: true })
  }
})
