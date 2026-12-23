import { test, expect, vi } from 'vitest'
import { managedWorkspaces } from './managed-workspaces.mjs'
import { githubStudioStore } from './github-store.mjs'

vi.mock('./github-store.mjs', () => ({ githubStudioStore: vi.fn() }))
vi.mock('./product-store.mjs', () => ({
  fileStudioStore: () => ({ read: async () => ({
    products: [{ repository: 'https://github.com/example/remote', storage: 'github' }],
  }) }),
}))

test('remote failures cannot block local work or redirect remote writes', async () => {
  const remote = { read: vi.fn().mockRejectedValue(Error('offline')) }
  githubStudioStore.mockResolvedValue(remote)
  const local = { read: async () => ({ products: [{ id: 'local', repository: 'https://github.com/example/local' }], ideas: [] }) }
  const managed = managedWorkspaces({ root: '.', local })
  const partial = await managed.read({ partial: true })
  expect(remote.read).toHaveBeenCalledTimes(2)
  expect(partial.unavailableRepositories).toEqual(['https://github.com/example/remote'])
  expect(managed.scope(partial, 'local')).toBe(local)
  expect(() => managed.scope(partial, 'remote')).toThrow('unavailable')
  await expect(managed.read()).rejects.toThrow('offline')
  remote.read.mockRejectedValueOnce(Error('temporary')).mockResolvedValue({
    products: [{ id: 'remote', repository: 'https://github.com/example/remote' }], ideas: [],
  })
  const restored = await managed.read({ partial: true })
  expect(restored.products).toHaveLength(2)
  expect(await managed.scope(restored, 'remote')).toBe(remote)
})
