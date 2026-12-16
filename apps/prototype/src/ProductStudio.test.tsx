// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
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
