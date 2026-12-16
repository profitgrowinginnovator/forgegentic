import { useEffect, useState } from 'react'
import type { FormEvent, MouseEvent } from 'react'
import {
  Activity, Archive, ArrowRight, Box, Check, ChevronRight, Circle, ClipboardCheck, Clock3, GitBranch, Layers3,
  Lightbulb, Plus, RotateCcw, Settings2, TriangleAlert, X,
} from 'lucide-react'
import WorkspaceTestPreview, { testFromLocation, testUrl } from './WorkspaceTestPreview'
import type { WorkspaceTest } from './WorkspaceTestPreview'
import './workspace-preview.css'

type Tab = 'Overview' | 'Features' | 'Work' | 'Releases & environments' | 'Settings'
type Workspace = { id: string; name: string; archived?: boolean }
type Decision = { status: 'Approved' | 'Changes requested'; note?: string }
type Dialog = 'workspace' | 'idea' | 'archive' | 'delete' | 'prototype-changes' | 'deployment-changes' | 'retire' | 'rollback'
const dialogNames: Record<Dialog, string> = {
  workspace: 'Add workspace', idea: 'New idea', archive: 'Archive workspace', delete: 'Delete workspace',
  'prototype-changes': 'Request prototype changes', 'deployment-changes': 'Request deployment changes', retire: 'Retire feature', rollback: 'Roll back release',
}
const dialogActions: Record<Dialog, string> = {
  workspace: 'Create workspace', idea: 'Submit idea', archive: 'Archive workspace', delete: 'Confirm delete',
  'prototype-changes': 'Send feedback', 'deployment-changes': 'Send feedback', retire: 'Confirm retirement', rollback: 'Confirm rollback',
}
type Work = { id: string; workspace: string; title: string; feature?: string; stage: string; status: string; detail: string }

const tabs: Tab[] = ['Overview', 'Features', 'Work', 'Releases & environments']
const stages = ['Idea', 'Discover', 'Prototype', 'Plan', 'Build', 'Verify', 'Review', 'Deploy', 'Operate', 'Evolve']
const features = [
  { id: 'health', name: 'Release health monitoring', status: 'Deployed', version: 'v0.2.0', detail: 'Checks the local release and records each health observation.' },
  { id: 'discovery', name: 'AI discovery', status: 'Deployed', version: 'v0.2.0', detail: 'Turns submitted ideas into requirements, questions and acceptance criteria.' },
  { id: 'preview', name: 'Interactive previews', status: 'In development', version: '', detail: 'Builds a clickable preview from the reviewed requirements.' },
  { id: 'digest', name: 'Daily release digest', status: 'Retired', version: 'v0.1.1', detail: 'Replaced by event history and health observations in the workspace.' },
]
const samples: Work[] = [
  { id: 'incidents', workspace: 'forgentic', title: 'Group repeated health failures', feature: 'health', stage: 'Verify', status: 'Ready to test',
    detail: 'Group repeated failed health checks for the same deployment into one incident so operators can triage it once.' },
  { id: 'feedback', workspace: 'forgentic', title: 'Collect feedback on interactive previews', feature: 'preview', stage: 'Prototype', status: 'Needs review',
    detail: 'Show the interactive preview and its feedback together. The operator can review the next revision with the original feedback in view.' },
  { id: 'rollback', workspace: 'forgentic', title: 'Explain why a release rolled back', stage: 'Discover', status: 'Ready',
    detail: 'Show the health signal and previous release version in the rollback history.' },
]

function Badge({ value }: { value: string }) {
  const mood = /Deployed|Healthy|Available|Approved/.test(value) ? 'good' : /Needs|In progress|In development|Changes requested|Ready to test/.test(value) ? 'attention' : 'neutral'
  return <span className={`wp-badge ${mood}`}><i />{value}</span>
}

export default function WorkspacePreview() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([
    { id: 'forgentic', name: 'Forgentic' }, { id: 'sandbox', name: 'Sandbox' },
  ])
  const [workspaceId, setWorkspaceId] = useState('forgentic')
  const [work, setWork] = useState(samples)
  const [tab, setTab] = useState<Tab>('Overview')
  const [globalSettings, setGlobalSettings] = useState(false)
  const [deleteId, setDeleteId] = useState<string>()
  const [featureId, setFeatureId] = useState<string>()
  const [workId, setWorkId] = useState<string>()
  const [stage, setStage] = useState<string>()
  const [dialog, setDialog] = useState<Dialog>()
  const [test, setTest] = useState(testFromLocation)
  const [tested, setTested] = useState('')
  const [buildResult, setBuildResult] = useState('')
  const [prototypeDecision, setPrototypeDecision] = useState<Decision>()
  const [deploymentDecision, setDeploymentDecision] = useState<Decision>()
  const [rollback, setRollback] = useState<{ from: string; to: string; reason: string }>()
  const runningRelease = rollback?.to ?? 'v0.2.0'
  const rollbackTarget = rollback ? undefined : 'v0.1.1'
  const [retired, setRetired] = useState<Record<string, string>>({})
  const [entry, setEntry] = useState('')
  const [description, setDescription] = useState('')
  const [notice, setNotice] = useState('')
  const workspace = workspaces.find(item => item.id === workspaceId)
  const archived = workspaces.filter(item => item.archived)
  const deleteTarget = archived.find(item => item.id === deleteId)
  const currentWork = work.filter(item => item.workspace === workspaceId)
  const currentFeatures = workspaceId === 'forgentic'
    ? features.map(item => retired[item.id] ? { ...item, status: 'Retired' }
      : item.status === 'Deployed' && item.version !== runningRelease ? { ...item, status: 'Available' } : item)
    : []
  const feature = currentFeatures.find(item => item.id === featureId)
  const item = currentWork.find(item => item.id === workId)
  const hasSampleDeployment = workspaceId === 'forgentic'
  const pendingPrototype = hasSampleDeployment && !prototypeDecision && currentWork.some(work => work.id === 'feedback')
  const pendingDeployment = hasSampleDeployment && !deploymentDecision
  const pendingCount = Number(pendingPrototype) + Number(pendingDeployment)
  const canDecide = Boolean(workspace && !workspace.archived)

  function navigate(next: Tab) {
    setTab(next)
    setFeatureId(undefined)
    setWorkId(undefined)
    setStage(undefined)
  }

  function selectWorkspace(id: string) {
    setWorkspaceId(id)
    setGlobalSettings(false)
    setNotice('')
    navigate('Overview')
  }

  function openFeature(id: string) { navigate('Features'); setFeatureId(id) }
  function openWork(id: string) { navigate('Work'); setWorkId(id) }

  useEffect(() => {
    function onHistory() { setTest(testFromLocation()) }
    window.addEventListener('popstate', onHistory)
    return () => window.removeEventListener('popstate', onHistory)
  }, [])

  function openTest(event: MouseEvent<HTMLAnchorElement>, kind: WorkspaceTest) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    history.pushState(null, '', testUrl(kind))
    setTest(kind)
  }

  function leaveTest(result?: string) {
    if (test === 'prototype') {
      if (result) setTested(result)
      openWork('feedback')
    } else {
      if (result) setBuildResult(result)
      openWork('incidents')
    }
    history.replaceState(null, '', '/?preview=workspace')
    setTest(undefined)
  }


  function openDialog(next: typeof dialog) {
    setEntry('')
    setDescription('')
    setDialog(next)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (dialog === 'workspace' && entry.trim()) {
      const id = crypto.randomUUID()
      setWorkspaces([...workspaces, { id, name: entry.trim() }])
      selectWorkspace(id)
    } else if (dialog === 'idea' && workspace && !workspace.archived && entry.trim() && description.trim()) {
      const id = crypto.randomUUID()
      setWork([...work, { id, title: entry.trim(), workspace: workspace.id, detail: description.trim(), stage: 'Idea', status: 'Ready' }])
      openWork(id)
    } else if (dialog === 'prototype-changes' && canDecide && entry.trim()) {
      setPrototypeDecision({ status: 'Changes requested', note: entry.trim() })
      setWork(work.map(item => item.id === 'feedback' ? { ...item, status: 'Changes requested' } : item))
    } else if (dialog === 'deployment-changes' && canDecide && entry.trim()) {
      setDeploymentDecision({ status: 'Changes requested', note: entry.trim() })
    } else if (dialog === 'retire' && canDecide && feature && entry.trim()) {
      setRetired({ ...retired, [feature.id]: entry.trim() })
      setNotice(`${feature.name} was retired in the preview.`)
    } else if (dialog === 'rollback' && canDecide && hasSampleDeployment && rollbackTarget && entry.trim()) {
      setRollback({ from: runningRelease, to: rollbackTarget, reason: entry.trim() })
      setDeploymentDecision(undefined)
      setNotice(`Local candidate rolled back to ${rollbackTarget} in the preview. Sample health check passed.`)
    } else if (dialog === 'archive' && workspace) {
      setWorkspaces(workspaces.map(item => item.id === workspace.id ? { ...item, archived: true } : item))
      setNotice(`${workspace.name} was archived in the preview.`)
      setGlobalSettings(true)
    } else if (dialog === 'delete' && deleteTarget && entry === deleteTarget.name) {
      const remaining = workspaces.filter(item => item.id !== deleteTarget.id)
      setWorkspaces(remaining)
      setWork(work.filter(item => item.workspace !== deleteTarget.id))
      if (workspaceId === deleteTarget.id) setWorkspaceId(remaining.find(item => !item.archived)?.id ?? '')
      setNotice(`${deleteTarget.name} was deleted from the preview.`)
    }
    setDialog(undefined)
  }

  if (test) return <WorkspaceTestPreview key={test} kind={test} leave={leaveTest} />

  return <div className="wp-shell">
    <aside className="wp-sidebar">
      <div className="wp-brand"><span><Layers3 size={21} /></span><div>Forgentic<small>Workspace studio</small></div></div>
      <nav aria-label="Preview workspaces">
        <div className="wp-nav-heading">Workspaces</div>
        {workspaces.filter(item => !item.archived).map(item => <button key={item.id}
          className={item.id === workspaceId ? 'selected' : ''} aria-current={item.id === workspaceId ? 'page' : undefined}
          onClick={() => selectWorkspace(item.id)}><GitBranch size={16} />{item.name}</button>)}
        <button onClick={() => openDialog('workspace')}><Plus size={16} /> Add workspace</button>
      </nav>
      <div className="wp-sidebar-footer">
        <button className="wp-global-settings" aria-current={globalSettings ? 'page' : undefined}
          onClick={() => { setNotice(''); setGlobalSettings(true) }}><Settings2 size={16} /> Forgentic settings</button>
        <a href="/" className="wp-exit"><ArrowRight size={15} /> Back to live studio</a>
      </div>
    </aside>

    <div className="wp-body">
      <header className="wp-top"><div>{globalSettings ? 'Forgentic' : 'Workspaces'} <ChevronRight size={14} /> <strong>{globalSettings ? 'Settings' : workspace?.name ?? 'Preview'}</strong></div><span>Design preview</span></header>
      <main className="wp-main">
        {globalSettings ? <>
          <div className="wp-heading"><div><h1>Forgentic settings</h1><p>Manage archived workspaces.</p></div></div>
          {notice && <p className="wp-notice" role="status">{notice}</p>}
          <section className="wp-panel" aria-labelledby="wp-archived">
            <div className="wp-panel-head"><h2 id="wp-archived">Archived workspaces ({archived.length})</h2><Archive size={17} /></div>
            {archived.map(target => <div className="wp-settings-row" key={target.id}>
              <div><h3>{target.name}</h3><p>Archived · history retained</p></div>
              <div className="wp-actions">
                <button className="wp-button" onClick={() => {
                  setWorkspaces(workspaces.map(item => item.id === target.id ? { ...item, archived: false } : item))
                  setNotice(`${target.name} was restored to the workspace sidebar.`)
                }}>Restore workspace</button>
                <button className="wp-button danger" onClick={() => {
                  setDeleteId(target.id)
                  openDialog('delete')
                }}>Delete workspace</button>
              </div>
            </div>)}
            {!archived.length && <p className="wp-empty">No archived workspaces.</p>}
          </section>
        </> : <>
        <div className="wp-heading"><div><h1>{workspace?.name ?? 'Workspaces'}</h1>
          <p>{workspace?.archived ? 'Archived workspace' : 'Features, delivery and releases in one workspace.'}</p></div>
          {workspace && <div className="wp-actions">
            <button className="wp-button" aria-pressed={tab === 'Settings'} onClick={() => navigate('Settings')}><Settings2 size={16} /> Settings</button>
            {!workspace.archived && <button className="wp-button primary" onClick={() => openDialog('idea')}><Plus size={17} /> New idea</button>}
          </div>}
        </div>
        {notice && <p className="wp-notice" role="status">{notice}</p>}
        {!workspace && <button className="wp-button" onClick={() => openDialog('workspace')}><Plus size={17} /> Add workspace</button>}
        {workspace && <>
          <nav className="wp-tabs" aria-label="Workspace views">
            {tabs.map(view => <button key={view} aria-current={tab === view ? 'page' : undefined} onClick={() => navigate(view)}>{view}</button>)}
          </nav>

          {tab === 'Overview' && <>
            <div className="wp-overview-summary">
              <div><span>Features</span><strong>{currentFeatures.length}</strong></div>
              <div><span>Active work</span><strong>{currentWork.filter(work => work.status !== 'Ready').length}</strong></div>
              <div><span>Approvals pending</span><strong>{pendingCount}</strong></div>
              <div><span>Running release</span><strong>{hasSampleDeployment ? runningRelease : '—'}</strong></div>
            </div>
            {hasSampleDeployment && <section className="wp-panel" aria-label="Approvals">
              <div className="wp-panel-head"><h2>Approvals</h2><ClipboardCheck size={17} /></div>
              <button className="wp-row" onClick={() => openWork('feedback')}>
                <span><strong>Prototype review</strong><small>Collect feedback on interactive previews · Revision 2</small></span>
                <Badge value={prototypeDecision?.status ?? 'Needs review'} /><ChevronRight size={16} />
              </button>
              <button className="wp-row" onClick={() => navigate('Releases & environments')}>
                <span><strong>Deployment review</strong><small>v0.2.1 → Local candidate</small></span>
                <Badge value={deploymentDecision?.status ?? 'Needs review'} /><ChevronRight size={16} />
              </button>
            </section>}
            <div className="wp-grid">
              <section className="wp-panel">
                <div className="wp-panel-head"><h2>In delivery</h2><button className="wp-link" onClick={() => navigate('Work')}>All work <ArrowRight size={15} /></button></div>
                {currentWork.length ? currentWork.map(work => <button key={work.id} className="wp-row" onClick={() => openWork(work.id)}>
                  <span><strong>{work.title}</strong><small>{work.stage}</small></span><Badge value={work.status} /><ChevronRight size={16} />
                </button>) : <p className="wp-empty">No work items yet.</p>}
              </section>
              <section className="wp-panel">
                <div className="wp-panel-head"><h2>Running now</h2><Activity size={17} /></div>
                {hasSampleDeployment ? <><div className="wp-runtime"><div className="wp-runtime-top"><strong>Local candidate</strong><Badge value="Healthy" /></div>
                  <p><Box size={15} /> {runningRelease}</p><button className="wp-link" onClick={() => navigate('Releases & environments')}>View environment <ArrowRight size={15} /></button></div>
                  <button className="wp-row" onClick={() => openFeature('health')}><span><strong>Release health monitoring</strong><small>{rollback ? 'Available in v0.2.0 · out of the running release' : retired.health ? 'Retired in catalogue · still in this release' : 'Feature deployed in this release'}</small></span><ChevronRight size={16} /></button></>
                  : <p className="wp-empty">No environments registered.</p>}
              </section>
            </div>
          </>}

          {tab === 'Features' && <div className={feature ? 'wp-grid' : undefined}>
            <section className="wp-panel"><div className="wp-panel-head"><h2>Feature catalogue</h2></div>
              {currentFeatures.map(value => <button key={value.id} className={`wp-row ${featureId === value.id ? 'chosen' : ''}`}
                aria-pressed={featureId === value.id} onClick={() => setFeatureId(value.id)}>
                <span><strong>{value.name}</strong>{value.version && <small>{value.version}</small>}</span><Badge value={value.status} /><ChevronRight size={16} />
              </button>)}
              {!currentFeatures.length && <p className="wp-empty">No features tracked yet.</p>}
            </section>
            {feature && <section className="wp-panel">
              <div className="wp-panel-head"><h2>{feature.name}</h2><Badge value={feature.status} /></div>
              <div className="wp-content"><p>{feature.detail}</p>
                {feature.version && feature.status !== 'In development' && <button className="wp-link" onClick={() => navigate('Releases & environments')}>See release {feature.version} <ArrowRight size={15} /></button>}
                {retired[feature.id] && <p className="wp-notice"><strong>Retirement reason:</strong> {retired[feature.id]}{feature.version && <> · Release {feature.version} remains unchanged.</>}</p>}
                {canDecide && feature.status !== 'Retired' && <div className="wp-actions">
                  <button className="wp-button danger" onClick={() => openDialog('retire')}>Retire feature</button>
                </div>}
              </div>
              <div className="wp-panel-head subtle"><h3>Related work</h3></div>
              {currentWork.filter(work => work.feature === feature.id).map(work => <button key={work.id} className="wp-row" onClick={() => openWork(work.id)}>
                <span><strong>{work.title}</strong><small>{work.stage}</small></span><Badge value={work.status} />
              </button>)}
              {!currentWork.some(work => work.feature === feature.id) && <p className="wp-empty">No linked work.</p>}
            </section>}
          </div>}

          {tab === 'Work' && <div className={item ? 'wp-grid wp-work-grid' : undefined}>
            <section className="wp-panel">
              <div className="wp-panel-head"><h2>Work items</h2></div>
              {currentWork.map(work => <button key={work.id} className={`wp-row ${workId === work.id ? 'chosen' : ''}`}
                aria-pressed={workId === work.id} onClick={() => openWork(work.id)}>
                <span><strong>{work.title}</strong><small>{work.stage}</small></span><Badge value={work.status} /><ChevronRight size={16} />
              </button>)}
              {!currentWork.length && <p className="wp-empty">Submit an idea to start tracking work.</p>}
            </section>
            {item && <section className="wp-panel">
              <div className="wp-panel-head"><h2>{item.title}</h2><Badge value={item.status} /></div>
              <div className="wp-stages" aria-label="Delivery lifecycle">
                {stages.map((value, index) => {
                  const state = index < stages.indexOf(item.stage) ? 'done' : value === item.stage ? 'current' : 'later'
                  const Icon = state === 'done' ? Check : state === 'current' ? Clock3 : Circle
                  return <button key={value} className={state} aria-pressed={(stage ?? item.stage) === value}
                    onClick={() => setStage(value)}><Icon size={13} />{value}</button>
                })}
              </div>
              <div className="wp-content"><h3>{stage ?? item.stage}</h3><p>{item.detail}</p>
                {item.feature && <button className="wp-link" onClick={() => openFeature(item.feature!)}>View linked feature <ArrowRight size={15} /></button>}
              </div>
              {item.id === 'incidents' && (stage ?? item.stage) === 'Verify' && <div className="wp-review">
                <div className="wp-runtime-top"><h3>Test build · v0.2.1</h3><Badge value={buildResult ? 'Tested' : 'Ready to test'} /></div>
                <p>Try the built feature in a test environment. The running release stays on {runningRelease}.</p>
                <a className="wp-button" href={testUrl('build')} onClick={event => openTest(event, 'build')}>Open test build <ArrowRight size={15} /></a>
                {buildResult && <p role="status"><Check size={15} /> {buildResult}</p>}
              </div>}
              {item.id === 'feedback' && (stage ?? item.stage) === 'Prototype' && <div className="wp-review">
                <div className="wp-runtime-top"><h3>Prototype review · Revision 2</h3><Badge value={prototypeDecision?.status ?? 'Needs review'} /></div>
                <p>Open the clickable prototype before making a decision.</p>
                <a className="wp-button" href={testUrl('prototype')} onClick={event => openTest(event, 'prototype')}>Open prototype <ArrowRight size={15} /></a>
                {tested && <p role="status"><Check size={15} /> {tested}</p>}
                {prototypeDecision?.note && <p><strong>Changes requested:</strong> {prototypeDecision.note}</p>}
                {!prototypeDecision && canDecide && <div className="wp-actions">
                  <button className="wp-button" onClick={() => openDialog('prototype-changes')}>Request changes</button>
                  <button className="wp-button primary" disabled={!tested} onClick={() => {
                    setPrototypeDecision({ status: 'Approved' })
                    setWork(work.map(item => item.id === 'feedback' ? { ...item, status: 'Approved' } : item))
                  }}>Approve prototype</button>
                </div>}
              </div>}

            </section>}
          </div>}

          {tab === 'Releases & environments' && <><div className="wp-grid">
            <section className="wp-panel"><div className="wp-panel-head"><h2>Environments</h2></div>
              {hasSampleDeployment ? <div className="wp-runtime"><div className="wp-runtime-top"><strong>Local candidate</strong><Badge value="Healthy" /></div>
                <p><Box size={15} /> {runningRelease}</p><p>Last sample health check passed.</p>
                {canDecide && rollbackTarget && <div className="wp-actions wp-rollback-actions">
                  <button className="wp-button" onClick={() => openDialog('rollback')}><RotateCcw size={15} /> Roll back release</button>
                </div>}
                <a className="wp-link" href={testUrl('build')} onClick={event => openTest(event, 'build')}>Open candidate test environment <ArrowRight size={15} /></a></div> : <p className="wp-empty">No environments registered.</p>}
            </section>
            <section className="wp-panel"><div className="wp-panel-head"><h2>Release history</h2></div>
              {hasSampleDeployment ? <><div className="wp-row"><span><strong>v0.2.0</strong><small>Release health monitoring and AI discovery</small></span><Badge value={rollback ? 'Rolled back' : 'Deployed'} /></div>
                <div className="wp-row"><span><strong>v0.1.1</strong><small>{rollback ? 'Restored release' : 'Previous release'}</small></span><Badge value={rollback ? 'Deployed' : 'Available'} /></div>
                {rollback && <div className="wp-row"><span><strong>Rollback · {rollback.from} → {rollback.to}</strong><small>{rollback.reason}</small></span><Badge value="Healthy" /></div>}</> : <p className="wp-empty">No releases yet.</p>}
            </section>
          </div>
          {hasSampleDeployment && <section className="wp-panel" aria-label="Deployment review">
            <div className="wp-panel-head"><h2>Deployment review · v0.2.1</h2><Badge value={deploymentDecision?.status ?? 'Needs review'} /></div>
            <div className="wp-content">
              <dl className="wp-deployment-facts">
                <div><dt>Target environment</dt><dd>Local candidate</dd></div>
                <div><dt>Current release</dt><dd>{runningRelease}</dd></div>
                <div><dt>Candidate release</dt><dd>v0.2.1</dd></div>
                <div><dt>Rollback target</dt><dd>{runningRelease}</dd></div>
              </dl>
              <p>Rolls out grouped health incidents to the local candidate environment.</p>
              <details className="wp-deployment-evidence"><summary>Review deployment evidence</summary>
                <ul><li>Acceptance suite · passed</li><li>Local image build · passed</li><li>Health check in an isolated container · passed</li></ul>
              </details>
              {deploymentDecision?.note && <p><strong>Changes requested:</strong> {deploymentDecision.note}</p>}
              {deploymentDecision?.status === 'Approved' && <p role="status">Approved for Local candidate. {runningRelease} is still running.</p>}
              {!deploymentDecision && canDecide && <div className="wp-actions">
                <button className="wp-button" onClick={() => openDialog('deployment-changes')}>Request changes</button>
                <button className="wp-button primary" onClick={() => setDeploymentDecision({ status: 'Approved' })}>Approve deployment</button>
              </div>}
            </div>
          </section>}
          </>}

          {tab === 'Settings' && <section className="wp-panel">
            <div className="wp-panel-head"><h2>Workspace settings</h2></div>
            <div className="wp-settings-row"><div><h3>Archive workspace</h3><p>Remove it from the sidebar and retain its history in Forgentic settings.</p></div>
              <button className="wp-button" onClick={() => openDialog('archive')}><Archive size={16} /> Archive workspace</button></div>
          </section>}
        </>}
        </>}
      </main>
    </div>
    {dialog && <div className="wp-backdrop" onKeyDown={event => { if (event.key === 'Escape') setDialog(undefined) }}>
      <form className="wp-dialog" role="dialog" aria-modal="true" aria-labelledby="wp-dialog-title" onSubmit={submit}>
        <div className="wp-panel-head"><h2 id="wp-dialog-title">{dialogNames[dialog]}</h2>
          <button type="button" className="wp-icon" aria-label="Close" onClick={() => setDialog(undefined)}><X size={19} /></button></div>
        <div className="wp-content">
          {dialog === 'workspace' && <label>Workspace name<input autoFocus required value={entry} onChange={event => setEntry(event.target.value)} /></label>}
          {dialog === 'idea' && <><label>Idea title<input autoFocus required value={entry} onChange={event => setEntry(event.target.value)} /></label>
            <label>Idea brief<textarea required rows={3} value={description} onChange={event => setDescription(event.target.value)} /></label></>}
          {dialog === 'archive' && <><p>Archive <strong>{workspace?.name}</strong> and pause new work?</p>
            {hasSampleDeployment && <p className="wp-warning"><TriangleAlert size={17} /> The local candidate is running. Archiving leaves it running.</p>}</>}
          {dialog === 'delete' && <><p>Delete the sample workspace and its records from this preview?</p>
            <label>Type {deleteTarget?.name} to confirm<input autoFocus required value={entry} onChange={event => setEntry(event.target.value)} /></label></>}
          {dialog === 'rollback' && <><p>Restore <strong>{rollbackTarget}</strong> in Local candidate, replacing the running release <strong>{runningRelease}</strong>?</p>
            <p>This preview simulates a health check after the rollback.</p></>}
          {dialog === 'retire' && <p>Retire <strong>{feature?.name}</strong> in the catalogue? Retirement does not change what is currently deployed.</p>}
          {['retire', 'prototype-changes', 'deployment-changes', 'rollback'].includes(dialog) && <label>
            {dialog === 'retire' ? 'Retirement reason' : dialog === 'rollback' ? 'Rollback reason' : 'What needs to change?'}<textarea autoFocus required rows={3} value={entry} onChange={event => setEntry(event.target.value)} />
          </label>}
          <div className="wp-actions"><button type="button" className="wp-button" onClick={() => setDialog(undefined)}>Cancel</button>
            <button className={`wp-button ${dialog === 'delete' || dialog === 'retire' || dialog === 'rollback' ? 'danger' : 'primary'}`}
              disabled={dialog === 'delete' ? entry !== deleteTarget?.name : dialog === 'rollback' && !entry.trim()}>
              {dialogActions[dialog]}
            </button></div>
        </div>
      </form>
    </div>}
  </div>
}
