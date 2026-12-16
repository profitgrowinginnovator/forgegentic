import { createContext } from 'react'

export type ManagedWorkspace = { id: string; name: string; repository: string; archivedAt?: string }

export const StudioNavigation = createContext<{
  products: ManagedWorkspace[]
  selected: string | null
  update: (products: ManagedWorkspace[]) => void
} | null>(null)

export function workspaceUrl(id: string) {
  return '/?' + new URLSearchParams({ workspace: id })
}
