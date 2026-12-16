import { Box, ChevronRight, ClipboardCheck, GitBranch, Layers3, Workflow as WorkflowIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export default function WorkspaceShell({ children, review, engine, selection, busy, onExample, onLifecycle }: {
  children: ReactNode
  review?: boolean
  engine?: boolean
  selection?: 'example' | 'lifecycle'
  busy?: boolean
  onExample: () => void
  onLifecycle: () => void
}) {
  return <div className="shell">
    <aside className="sidebar" aria-label="Workspace">
      <div className="brand"><span className="brand-icon"><Layers3 size={22} /></span><div>Forgentic<small>Workflow studio</small></div></div>
      <nav aria-label="Workflows">
        <p className="nav-label">Workspace</p>
        <button className={selection === 'example' ? 'selected' : ''} aria-current={selection === 'example' ? 'page' : undefined} disabled={busy} onClick={onExample}><WorkflowIcon size={17} /> Release example</button>
        <button className={selection === 'lifecycle' ? 'selected' : ''} aria-current={selection === 'lifecycle' ? 'page' : undefined} disabled={busy} onClick={onLifecycle}><GitBranch size={17} /> Forgentic builds itself</button>
        {review && <span className="workspace-current" aria-current="page"><ClipboardCheck size={17} /> Candidate review</span>}
      </nav>
      <div className="environment"><span className="live-dot" /><div>{review ? 'Local run' : engine ? 'Rust evaluator' : 'Local simulator'}<small>{review ? 'Forgentic workspace' : 'Prototype workspace'}</small></div></div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <div className="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{review ? 'Candidate review' : 'Workflow runs'}</strong></div>
        <span className="mode"><Box size={14} />{review ? 'Completed run' : 'Simulated run'}</span>
      </header>
      {children}
    </div>
  </div>
}
