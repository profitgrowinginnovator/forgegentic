import { useContext, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRight, Check, ChevronRight, Circle, Clock3, GitBranch, Plus, RotateCcw, Square } from 'lucide-react'
import { StudioNavigation, workspaceUrl } from './studio-navigation'
import type { ManagedWorkspace } from './studio-navigation'

type DiscoveryResult = {
  requirements: string[]; assumptions: string[]; questions: string[]; acceptance: string[]
}
type Idea = {
  id: string; productId: string; title: string; description: string; createdAt: string
  lifecycle?: 'stopped' | 'rework'; reason?: string; history?: { reason?: string }[]
  discovery?: { status: 'running' | 'passed' | 'failed' | 'cancelled'; runId: string; result?: DiscoveryResult; error?: string }
  answers?: string[]
}
type Studio = { repositories: string[]; products: ManagedWorkspace[]; ideas: Idea[]; selectedProductId?: string }
type Action =
  | { action: 'register'; name: string; repository: string }
  | { action: 'submit-idea'; productId: string; title: string; description: string }
  | { action: 'discover'; ideaId: string }
  | { action: 'answer'; ideaId: string; runId: string; answers: string[] }
  | { action: 'stop'; ideaId: string; reason: string }
  | { action: 'rework'; ideaId: string; reason: string; description: string }

const endpoint = '/api/v1/studio'
const stages = ['Idea', 'Discover', 'Prototype', 'Plan', 'Build', 'Verify', 'Review', 'Deploy', 'Operate', 'Maintain', 'Evolve'] as const
type Stage = typeof stages[number]

function ideaStatus(idea: Idea) {
  if (idea.lifecycle === 'stopped') return 'Stopped'
  if (idea.lifecycle === 'rework') return 'Rework'
  if (idea.discovery?.status === 'running') return 'Discovering'
  if (idea.discovery?.status === 'failed') return 'Discovery failed'
  if (idea.discovery?.status === 'passed') return idea.answers?.length ? 'Discovery complete' : 'Needs answers'
  return 'Ready for discovery'
}

function StagePanel({ idea, busy, mutate }: {
  idea: Idea; busy: boolean; mutate: (action: Action) => Promise<Studio | undefined>
}) {
  const discovery = idea.discovery
  const result = discovery?.result
  const stopped = idea.lifecycle === 'stopped'
  const active = discovery?.status === 'running'
  const [selection, setSelection] = useState<Stage>()
  const stage = selection ?? (discovery ? 'Discover' : 'Idea')
  const [change, setChange] = useState<'stop' | 'rework'>()
  const [reason, setReason] = useState('')
  const [brief, setBrief] = useState(idea.description)
  const [draft, setDraft] = useState<{ runId: string; values: string[] }>()
  const runId = discovery?.runId ?? ''
  const answers = draft?.runId === runId ? draft.values : idea.answers ?? result?.questions.map(() => '') ?? []
  const discoveryAction = result ? 'Refine discovery' : discovery?.status === 'failed' ? 'Retry discovery' : 'Start discovery'

  async function saveChange(event: FormEvent) {
    event.preventDefault()
    if (!change || !reason.trim()) return
    const action: Action = change === 'stop' ? { action: 'stop', ideaId: idea.id, reason }
      : { action: 'rework', ideaId: idea.id, reason, description: brief }
    if (await mutate(action)) {
      setChange(undefined)
      setSelection(change === 'rework' ? 'Idea' : undefined)
      setReason('')
    }
  }

  return <section className="panel studio-delivery" aria-label="Idea delivery lifecycle">
    <div className="panel-heading studio-delivery-heading"><div>
      <h2>{idea.title}</h2><p>{ideaStatus(idea)}</p>
    </div><div className="actions">
      <button className="button" disabled={busy} onClick={() => { setChange('rework'); setBrief(idea.description); setReason('') }}><RotateCcw size={15} /> Rework idea</button>
      {!stopped && <button className="button studio-stop" disabled={busy} onClick={() => { setChange('stop'); setReason('') }}><Square size={14} /> Stop idea</button>}
    </div></div>
    <div className="stages studio-stages" aria-label="Delivery stages">
      {stages.map(item => {
        const complete = item === 'Idea' || item === 'Discover' && discovery?.status === 'passed'
        const running = item === 'Discover' && active
        const Icon = complete ? Check : running ? Clock3 : Circle
        return <button key={item} className={'stage' + (stage === item ? ' current' : '')} aria-pressed={stage === item}
          onClick={() => setSelection(item)}><Icon className={complete ? 'succeeded' : running ? 'awaiting_approval' : 'muted'} size={14} />{item}</button>
      })}
    </div>
    <div className="studio-stage-body">
      {change && <form className="studio-form studio-decision" onSubmit={saveChange}>
        <h3>{change === 'stop' ? 'Stop this idea' : 'Send this idea for rework'}</h3>
        <p>{change === 'stop' ? 'Stop active work and keep its history. You can rework the idea later.' : 'Keep the previous work in history and return the revised brief to Idea.'}</p>
        <label>Reason<textarea required maxLength={500} rows={2} value={reason} onChange={e => setReason(e.target.value)} /></label>
        {change === 'rework' && <label>Revised brief<textarea required maxLength={4000} rows={4} value={brief} onChange={e => setBrief(e.target.value)} /></label>}
        <div className="actions">
          <button type="button" className="button" onClick={() => setChange(undefined)}>Cancel</button>
          <button className="button primary" disabled={busy || !reason.trim() || (change === 'rework' && !brief.trim())}>{change === 'stop' ? 'Confirm stop' : 'Save rework'}</button>
        </div>
      </form>}
      {idea.reason && <p className="studio-note"><strong>{stopped ? 'Stopped' : 'Rework notes'}</strong> · {idea.reason}</p>}
      {stage === 'Idea' && <div className="studio-stage-section">
        <h3>Idea brief</h3><p>{idea.description}</p>
        {!stopped && !discovery && <button className="button primary" disabled={busy} onClick={() => {
          setSelection('Discover')
          void mutate({ action: 'discover', ideaId: idea.id })
        }}>Start discovery <ArrowRight size={15} /></button>}
      </div>}
      {stage === 'Discover' && <div className="studio-stage-section">
        <h3>Discovery</h3>
        <p role="status">{ideaStatus(idea)}{discovery && <> · Run <code>{discovery.runId}</code></>}</p>
        {discovery?.error && <p className="error">{discovery.error}</p>}
        {active && <p>Forgentic is examining the repository and drafting requirements.</p>}
        {!stopped && !active && (!result || Boolean(idea.answers?.length)) &&
          <button className="button primary" disabled={busy} onClick={() => void mutate({ action: 'discover', ideaId: idea.id })}>{discoveryAction}</button>}
        {result && <>
          <div className="studio-evidence">
            {([['Requirements', result.requirements], ['Assumptions', result.assumptions], ['Acceptance criteria', result.acceptance]] as const).map(([label, values]) =>
              <div key={label}><h4>{label}</h4>{values.length ? <ul>{values.map((value, index) => <li key={index}>{value}</li>)}</ul> : <p>None recorded.</p>}</div>)}
          </div>
          <form className="studio-form" onSubmit={async event => {
            event.preventDefault()
            if (await mutate({ action: 'answer', ideaId: idea.id, runId, answers })) setDraft(undefined)
          }}>
            <h4>Clarification questions</h4>
            {result.questions.map((question, index) => <label key={index}>{question}
              <textarea required maxLength={500} rows={2} disabled={busy || stopped} value={answers[index] ?? ''}
                onChange={event => setDraft({ runId, values: result.questions.map((_, i) => i === index ? event.target.value : answers[i] ?? '') })} />
            </label>)}
            {!stopped && <button className="button primary" disabled={busy || result.questions.some((_, i) => !answers[i]?.trim())}>Save answers</button>}
          </form>
        </>}
      </div>}
      {stage !== 'Idea' && stage !== 'Discover' && <div className="studio-stage-section">
        <h3>{stage}</h3><p>{stopped ? 'This idea is stopped.' : 'No work has started at this stage.'}</p>
      </div>}
      {!!idea.history?.length && <details className="studio-history"><summary>Idea history ({idea.history.length})</summary>
        <ul>{idea.history.map((entry, index) => <li key={index}>{entry.reason ?? 'Previous discovery run retained'}</li>)}</ul>
      </details>}
    </div>
  </section>
}

export default function ProductStudio({ workspace }: { workspace: string | null }) {
  const navigation = useContext(StudioNavigation)
  const updateNavigation = navigation?.update
  const [studio, setStudio] = useState<Studio>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [ideaId, setIdeaId] = useState<string>()
  const [newIdea, setNewIdea] = useState(false)
  const [name, setName] = useState('')
  const [repository, setRepository] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const products = studio?.products ?? []
  const product = workspace === 'new' ? undefined : !workspace || workspace === 'products'
    ? products[0] : products.find(item => item.id === workspace)
  const ideas = (studio?.ideas ?? []).filter(item => item.productId === product?.id).reverse()
  const idea = ideas.find(item => item.id === ideaId) ?? ideas.find(item => item.discovery?.status === 'running') ?? ideas[0]

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function load() {
      let shouldPoll = false
      try {
        const response = await fetch(endpoint, { signal: controller.signal })
        if (!response.ok) throw new Error('Workspace service is unavailable.')
        const data: Studio = await response.json()
        setStudio(data)
        updateNavigation?.(data.products)
        shouldPoll = data.ideas.some(item => item.discovery?.status === 'running')
      } catch {
        if (!controller.signal.aborted) setError('Workspace service is unavailable.')
      }
      if (shouldPoll && !controller.signal.aborted) timer = setTimeout(load, 1500)
    }
    void load()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [updateNavigation, busy])

  async function mutate(action: Action) {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Workspace action failed.')
      setStudio(data)
      updateNavigation?.(data.products)
      return data as Studio
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Workspace action failed.')
    } finally {
      setBusy(false)
    }
  }

  const repo = repository || studio?.repositories?.[0] || ''
  return <main className="studio-page">
    <div className="page-heading"><div>
      <h1>{product?.name ?? (studio ? 'Add workspace' : 'Workspaces')}</h1>
      <p>{product ? <><GitBranch size={14} /> <code>{product.repository}</code></> : 'Choose a local Git repository for this workspace.'}</p>
    </div>{product && <button className="button primary" onClick={() => setNewIdea(value => !value)}><Plus size={16} /> New idea</button>}</div>
    {error && <p className="error" role="alert">{error}</p>}
    {!studio && !error && <p role="status">Loading workspace…</p>}
    {studio && !product && <section className="panel" aria-label="Add workspace">
      <div className="panel-heading"><h2>Workspace details</h2></div>
      <form className="studio-form studio-create" onSubmit={async event => {
        event.preventDefault()
        const added = await mutate({ action: 'register', name, repository: repo })
        if (added?.selectedProductId) location.assign(workspaceUrl(added.selectedProductId))
      }}>
        <label>Workspace name<input value={name} required maxLength={100} onChange={e => setName(e.target.value)} /></label>
        <label>Git repository<select value={repo} required onChange={e => setRepository(e.target.value)}>
          {(studio.repositories ?? []).map(path => <option key={path} value={path}>{path}</option>)}
        </select></label>
        <button className="button primary" disabled={busy || !name.trim() || !repo}>Create workspace</button>
      </form>
    </section>}
    {product && <>
      <div className="summary" aria-label="Workspace overview">
        <div><small>Ideas</small><strong>{ideas.length}</strong></div>
        <div><small>In progress</small><strong>{ideas.filter(item => item.discovery?.status === 'running').length}</strong></div>
        <div><small>Needs attention</small><strong>{ideas.filter(item => ['Needs answers', 'Discovery failed', 'Rework'].includes(ideaStatus(item))).length}</strong></div>
        <div><small>Stopped</small><strong>{ideas.filter(item => item.lifecycle === 'stopped').length}</strong></div>
      </div>
      {newIdea && <section className="panel" aria-label="Submit a new idea">
        <div className="panel-heading"><h2>New idea</h2></div>
        <form className="studio-form studio-create" onSubmit={async event => {
          event.preventDefault()
          const updated = await mutate({ action: 'submit-idea', productId: product.id, title, description })
          if (updated) {
            setIdeaId(updated.ideas.at(-1)?.id)
            setTitle(''); setDescription(''); setNewIdea(false)
          }
        }}>
          <label>Idea title<input required maxLength={160} value={title} onChange={e => setTitle(e.target.value)} /></label>
          <label>Idea brief<textarea required maxLength={4000} rows={4} value={description} onChange={e => setDescription(e.target.value)} /></label>
          <div className="actions"><button className="button" type="button" onClick={() => setNewIdea(false)}>Cancel</button>
            <button className="button primary" disabled={busy || !title.trim() || !description.trim()}>Submit idea</button></div>
        </form>
      </section>}
      <div className="studio-workspace">
        <section className="panel" aria-label="Workspace ideas">
          <div className="panel-heading"><h2>Ideas</h2></div>
          {ideas.length ? <ul className="studio-ideas">{ideas.map(item => <li key={item.id}>
            <button type="button" aria-pressed={item.id === idea?.id} onClick={() => setIdeaId(item.id)}>
              <span><strong>{item.title}</strong><small>{ideaStatus(item)}</small></span><ChevronRight size={16} />
            </button>
          </li>)}</ul> : <p className="studio-empty">Submit your first idea to start discovery.</p>}
        </section>
        {idea && <StagePanel key={idea.id} idea={idea} busy={busy} mutate={mutate} />}
      </div>
    </>}
  </main>
}
