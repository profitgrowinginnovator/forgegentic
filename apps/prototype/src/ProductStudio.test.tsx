// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import ProductStudio from './ProductStudio'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('opens a real workspace with no example content or invented deployment', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    repositories: ['/repo'],
    products: [{ id: 'test', name: 'Test workspace', repository: '/repo' }],
    ideas: [],
    docker: false,
  }))))
  render(<ProductStudio workspace="test" globalSettings={false} />)
  await screen.findByRole('heading', { name: 'Test workspace' })
  expect(screen.getByText('No release is running.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'New idea' })).toBeTruthy()
  expect(screen.queryByText('Release example')).toBeNull()
  expect(screen.queryByText('Forgegentic builds itself')).toBeNull()
})

it('surfaces the service setup message when the deployed UI has no backend', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    error: 'Connect a product studio backend.',
  }), { status: 503 })))
  render(<ProductStudio workspace={null} globalSettings={false} />)
  expect((await screen.findByRole('alert')).textContent).toBe('Connect a product studio backend.')
})

it('opens review after verification and sends document feedback for the exact candidate', async () => {
  const commit = 'a'.repeat(64)
  const workspace = { id: 'test', name: 'Test workspace', repository: 'https://github.com/example/project' }
  const idea = {
    id: 'idea', productId: workspace.id, title: 'Save progress', description: 'Persist the checklist.',
    prototype: { digest: 'preview', decision: { status: 'approved' } }, candidateFingerprint: 'fingerprint',
  }
  const data = { repositories: [workspace.repository], products: [workspace], ideas: [idea], docker: true, candidateBuild: true }
  const document = { path: 'docs/test-cases.md', source: '## Checklist tests\n\n- **Reload** the checklist.', diff: '+## Checklist tests' }
  const candidate = { status: 'passed', phase: 'verifying', commit, changedPaths: [document.path] }
  let polls = 0
  const fetch = vi.fn(async (_url: string, options?: RequestInit) => {
    const action = options?.body && JSON.parse(String(options.body))
    if (action?.action === 'candidate-status') {
      return new Response(JSON.stringify({ ...data, candidate: ++polls === 1 ? { status: 'running', phase: 'verifying' } : candidate }))
    }
    if (action?.action === 'candidate-review') return new Response(JSON.stringify({
      ...data, candidate: { ...candidate, documents: [document], checks: 'Functional tests passed', approvalKey: 'key' },
    }))
    if (action?.action === 'candidate-rework') return new Response(JSON.stringify({
      ...data, candidate: { status: 'running', phase: 'developing' },
    }))
    return new Response(JSON.stringify(data))
  })
  vi.stubGlobal('fetch', fetch)
  render(<ProductStudio workspace={workspace.id} globalSettings={false} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Work' }))
  fireEvent.click(await screen.findByRole('button', { name: idea.title }))
  expect(await screen.findByText('Running verification checks')).toBeTruthy()
  expect(await screen.findByRole('heading', { name: 'Review verified changes' }, { timeout: 4500 })).toBeTruthy()
  fireEvent.click(await screen.findByRole('tab', { name: 'Project documents' }))
  expect(screen.getByRole('heading', { name: 'Checklist tests' })).toBeTruthy()
  expect(screen.getByText('Reload').tagName).toBe('STRONG')
  fireEvent.click(screen.getByRole('button', { name: 'Source' }))
  expect(screen.getByText(/## Checklist tests/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Request rework' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'What should change?' }), { target: { value: 'Cover restart after completion.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send feedback and rebuild' }))
  expect(await screen.findByText('Developing candidate')).toBeTruthy()
  expect(fetch.mock.calls.some(([, request]) => {
    const action = request?.body && JSON.parse(String(request.body))
    return action?.action === 'candidate-rework' && action.commit === commit &&
      action.feedback === 'Cover restart after completion.' && action.path === document.path
  })).toBe(true)
})
