import StudioUpdates from './StudioUpdates'
import './workspace-setup.css'
import { Box, ChevronRight, ClipboardCheck, FolderGit2, Plus, Settings2 } from 'lucide-react'
import { useContext } from 'react'
import type { ReactNode } from 'react'
import { StudioNavigation, workspaceUrl } from './studio-navigation'

export default function WorkspaceShell({ children, review = false }: { children: ReactNode; review?: boolean }) {
  const navigation = useContext(StudioNavigation)
  const currentWorkspace = navigation?.products.find(product => product.id === navigation.selected)
  return <div className="shell">
    <aside className="sidebar" aria-label="Workspace">
      <a className="brand studio-ribbon-mark" href="/" aria-label="Forgegentic home"><img src="/favicon.png" alt="Forgegentic" width={1254} height={1254} /></a>
      <nav aria-label="Workflows">
        {navigation && <div className="workspace-list">
          <p className="nav-label">Workspaces</p>
          {navigation.products.map(product => <a key={product.id} href={workspaceUrl(product.id)}
            className={navigation.selected === product.id ? 'selected' : undefined}
            aria-current={navigation.selected === product.id ? 'page' : undefined}>
            <FolderGit2 size={17} /><span>{product.name}</span>
          </a>)}
          <a href={workspaceUrl('new')} aria-current={navigation.selected === 'new' ? 'page' : undefined}
            className={navigation.selected === 'new' ? 'selected' : undefined}><Plus size={17} /> Add workspace</a>
        </div>}
        {review && <span className="workspace-current" aria-current="page"><ClipboardCheck size={17} /> Candidate review</span>}
      </nav>
      {navigation && <a className="studio-settings-link" href="/?settings=forgegentic"><Settings2 size={16} /> Forgegentic settings</a>}
      <div className="environment"><span className="live-dot" /><div>{review ? 'Candidate review' : 'Product studio'}</div></div>
    </aside>
    <div className="workspace">
      <header className="topbar studio-brand-header">
        <img className="studio-wordmark" src="/forgegentic-logo.png" alt="Forgegentic Studio" width={2172} height={724} />
        <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{review ? 'Candidate review' : currentWorkspace?.name ?? 'Workspaces'}</strong></div>
        {review ? <span className="mode"><Box size={14} />Run evidence</span> : <StudioUpdates />}
      </header>
      {children}
    </div>
  </div>
}
