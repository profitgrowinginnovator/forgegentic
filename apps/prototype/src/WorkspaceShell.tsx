import { Box, ChevronRight, ClipboardCheck, FolderGit2, GitBranch, Layers3, Plus, Settings2, Workflow as WorkflowIcon } from 'lucide-react'
import { useContext } from 'react'
import type { ReactNode } from 'react'
import { StudioNavigation, workspaceUrl } from './studio-navigation'

export default function WorkspaceShell({ children, review, studio, engine, selection, busy, onExample, onLifecycle }: {
  children: ReactNode
  review?: boolean
  studio?: boolean
  engine?: boolean
  selection?: 'example' | 'lifecycle'
  busy?: boolean
  onExample: () => void
  onLifecycle: () => void
}) {
  const navigation = useContext(StudioNavigation)
  const currentWorkspace = navigation?.products.find(product => product.id === navigation.selected)
  return <div className="shell">
    <aside className="sidebar" aria-label="Workspace">
      <div className="brand"><span className="brand-icon"><Layers3 size={22} /></span><div>Forgentic<small>Workflow studio</small></div></div>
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
        <p className="nav-label">{navigation ? 'Examples' : 'Workspace'}</p>
        <button className={selection === 'example' ? 'selected' : ''} aria-current={selection === 'example' ? 'page' : undefined} disabled={busy} onClick={onExample}><WorkflowIcon size={17} /> Release example</button>
        <button className={selection === 'lifecycle' ? 'selected' : ''} aria-current={selection === 'lifecycle' ? 'page' : undefined} disabled={busy} onClick={onLifecycle}><GitBranch size={17} /> Forgentic builds itself</button>
        {review && <span className="workspace-current" aria-current="page"><ClipboardCheck size={17} /> Candidate review</span>}
      </nav>
      {navigation && <a className="studio-settings-link" href="/?settings=forgentic"><Settings2 size={16} /> Forgentic settings</a>}
      <div className="environment"><span className="live-dot" /><div>{studio ? 'Local product studio' : review ? 'Local run' : engine ? 'Rust evaluator' : 'Local simulator'}<small>{review || studio ? 'Forgentic workspace' : 'Prototype workspace'}</small></div></div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{studio ? currentWorkspace?.name ?? 'Add workspace' : review ? 'Candidate review' : 'Workflow runs'}</strong></div>
        <span className="mode"><Box size={14} />{studio ? 'Local studio' : review ? 'Completed run' : 'Simulated run'}</span>
      </header>
      {children}
    </div>
  </div>
}
