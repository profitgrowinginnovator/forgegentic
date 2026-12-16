import { useContext, useEffect, useState } from 'react'
import {
  Activity, ArrowDown, ArrowRight, Braces, Check, CircleDashed, Clock3,
  LockKeyhole, Play, RotateCcw, Workflow as WorkflowIcon, X,
} from 'lucide-react'
import { evaluate, parseWorkflow } from './evaluate'
import type { Adapter, Decision, Snapshot, State, Workflow } from './evaluate'
import { StudioNavigation } from './studio-navigation'
import WorkspaceShell from './WorkspaceShell'
import { ReviewGate } from './ReviewGate'
import { initialWorkflow, lifecycle, lifecycleWorkflow, nextWorkflow } from './scenarios'

const stateLabels: Record<State, string> = {
  pending: 'Pending', succeeded: 'Succeeded', awaiting_approval: 'Awaiting approval',
  rejected: 'Rejected', blocked: 'Blocked',
}
const errors = {
  INVALID_JSON: 'The editor contains malformed JSON.',
  INVALID_REQUEST: 'Use the required workflow shape and unique JSON member names.',
  INVALID_WORKFLOW: 'Check step IDs, dependencies and cycles.',
  INVALID_DECISION: 'The decision must target an eligible approval step.',
}
const stateIcons = { succeeded: Check, pending: CircleDashed, awaiting_approval: Clock3, rejected: X, blocked: LockKeyhole }
type Scenario = 'example' | 'lifecycle' | 'next' | 'custom'
const scenarios = {
  example: { title: 'Release workflow', description: 'Review the release gate and see how your decision affects dependent steps.', workflow: initialWorkflow },
  lifecycle: { title: 'Forgentic builds itself', description: 'Follow a change to Forgentic from its first brief through production and into the next iteration.', workflow: lifecycleWorkflow },
  next: { title: 'Explain blocked steps', description: 'Start the next iteration with a change proposed by the previous run’s operational feedback.', workflow: nextWorkflow },
  custom: { title: 'Custom workflow', description: 'Explore the dependencies, approvals and outcomes of your workflow.', workflow: initialWorkflow },
}
const format = (value: unknown) => JSON.stringify(value, null, 2)

export default function App({ adapter = evaluate, engine = false, reviewMode = false, startLifecycle = false }: { adapter?: Adapter; engine?: boolean; reviewMode?: boolean; startLifecycle?: boolean }) {
  const navigation = useContext(StudioNavigation)
  const [active, setActive] = useState<{ workflow: Workflow; snapshot: Snapshot; decisions: Record<string, Decision>; scenario: Scenario }>()
  const [draft, setDraft] = useState(format(initialWorkflow))
  const [editor, setEditor] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [stage, setStage] = useState(4)
  const [reviews, setReviews] = useState<Record<string, string>>({})
  const scenario = active?.scenario ?? 'example'
  const isLifecycle = scenario === 'lifecycle' || scenario === 'next'
  const snapshot = active?.snapshot
  const states = new Map(snapshot?.steps.map(step => [step.id, step.state]))
  const awaiting = snapshot?.steps.filter(step => step.state === 'awaiting_approval') ?? []
  const succeeded = snapshot?.steps.filter(step => step.state === 'succeeded').length ?? 0
  const stageInfo = lifecycle[stage]
  const stageId = scenario === 'next' && stage === 0 ? 'explain-blocked-steps' : stageInfo.id

  async function run(workflow: unknown, decisions: Record<string, Decision>, next: Scenario, replaceDraft = false) {
    setBusy(true)
    setError('')
    try {
      const result = await adapter({ version: 1, workflow, decisions })
      if ('error' in result) {
        setError(result.error.code + ' · ' + errors[result.error.code])
        return false
      }
      setActive({ workflow: workflow as Workflow, snapshot: result, decisions, scenario: next })
      if (replaceDraft) setDraft(format(workflow))
      return true
    } catch {
      setError('Transport failure · The evaluation could not be reached. Try again.')
      return false
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (startLifecycle) void run(lifecycleWorkflow, {}, 'lifecycle', true)
    else void run(initialWorkflow, {}, 'example')
  }, [adapter, startLifecycle])

  async function load(next: Exclude<Scenario, 'custom'>) {
    if (await run(scenarios[next].workflow, {}, next, true)) {
      setReviews({})
      setEditor(false)
      setStage(4)
    }
  }

  function apply() {
    const parsed = parseWorkflow(draft)
    if ('code' in parsed) setError(parsed.code + ' · ' + errors[parsed.code])
    else void run(parsed.workflow, {}, 'custom').then(applied => { if (applied) setReviews({}) })
  }

  async function decide(id: string, decision: Decision, feedback: string) {
    if (active && await run(active.workflow, { ...active.decisions, [id]: decision }, scenario) && decision === 'reject') {
      setReviews(previous => ({ ...previous, [id]: feedback }))
    }
  }

  return (
    <WorkspaceShell engine={engine} busy={busy} selection={scenario === 'example' ? 'example' : isLifecycle ? 'lifecycle' : undefined}
      onExample={() => navigation ? location.assign('/?workflow=example') : void load('example')}
      onLifecycle={() => navigation ? location.assign('/?workflow=lifecycle') : void load('lifecycle')}>
        <main aria-busy={busy}>
          <div className="page-heading">
            <div><h1>{scenarios[scenario].title}</h1><p>{scenarios[scenario].description}</p></div>
            <div className="actions">
              <button className="button" aria-expanded={editor} disabled={busy} onClick={() => setEditor(!editor)}><Braces size={16} /> Workflow JSON</button>
              <button className="button" disabled={busy} onClick={() => void load('example')}><RotateCcw size={15} /> Reset</button>
            </div>
          </div>

          <div className="summary" aria-live="polite">
            <div><small>Run status</small><strong><span className={'status-dot ' + (snapshot?.status ?? '')} />{snapshot?.status ?? 'Evaluating'}</strong></div>
            <div><small>Steps succeeded</small><strong>{succeeded} <span>/ {snapshot?.steps.length ?? 0}</span></strong></div>
            <div><small>Awaiting approval</small><strong>{awaiting.length}</strong></div>
            <div><small>Recorded events</small><strong>{snapshot?.events.length ?? 0}</strong></div>
          </div>

          {isLifecycle && <section className="panel lifecycle" aria-labelledby="lifecycle-title">
            <div className="panel-heading"><div><h2 id="lifecycle-title">Delivery lifecycle</h2><p>Inspect each stage and its simulated output.</p></div></div>
            <div className="stages">{lifecycle.map((item, index) => {
              const state = states.get(scenario === 'next' && index === 0 ? 'explain-blocked-steps' : item.id) ?? 'pending'
              const Icon = stateIcons[state]
              return <button key={item.id} className={stage === index ? 'stage current' : 'stage'} aria-pressed={stage === index} onClick={() => setStage(index)}>
                <Icon size={15} className={state} />{item.title}
              </button>
            })}</div>
            <div className="stage-detail">
              <div><h3>{scenario === 'next' && stage === 0 ? 'Explain which prerequisite blocked a step' : stageInfo.task}</h3><p>{scenario === 'next' && stage === 0 ? 'Use the previous run’s feedback to specify clearer blocked-step messages.' : stageInfo.detail}</p>
              {states.get(stageId) === 'succeeded' && <p className="output">{scenario === 'next' && stage === 0 ? 'Brief · show the first rejected or blocked prerequisite' : stageInfo.output}</p>}</div>
              {stageInfo.id === 'evolve-product' && states.get(stageId) === 'succeeded' && scenario === 'lifecycle' &&
                <button className="button primary" disabled={busy} onClick={() => void load('next')}>Start next iteration <ArrowRight size={16} /></button>}
            </div>
          </section>}

          {awaiting.length > 0 && <section className="approval" aria-labelledby="approval-title">
            <div className="approval-icon"><Clock3 size={20} /></div>
            <div className="approval-body">
              <h2 id="approval-title">Approval required</h2>
              <p>Dependent steps need your decision to proceed.</p>
              {awaiting.map(({ id }) => reviewMode && active ? <ReviewGate
                key={id} id={id} workflow={active.workflow} snapshot={active.snapshot} busy={busy}
                decide={(decision, feedback) => decide(id, decision, feedback)} /> : <div className="gate" key={id}>
                <code>{id}</code>
                <div className="actions">
                  <button className="button" disabled={busy} onClick={() => active && void run(active.workflow, { ...active.decisions, [id]: 'reject' }, scenario)}><X size={16} /> Reject<span className="sr-only"> {id}</span></button>
                  <button className="button primary" disabled={busy} onClick={() => active && void run(active.workflow, { ...active.decisions, [id]: 'approve' }, scenario)}><Check size={16} /> Approve<span className="sr-only"> {id}</span></button>
                </div>
              </div>)}
            </div>
          </section>}

          {reviewMode && Object.entries(reviews).map(([id, feedback]) =>
            states.get(id) === 'rejected' && <section className="gate-review change-request" key={id} aria-label={`Changes requested for ${id}`}>
              <h3>Changes requested for <code>{id}</code></h3>
              <p>{feedback}</p>
              <p className="muted">Waiting for a revised candidate.</p>
            </section>)}

          {error && <p className="error" role="alert">{error}</p>}

          {editor && <section className="panel editor">
            <div className="panel-heading"><div><h2><label htmlFor="workflow-json">Workflow JSON</label></h2><p>Apply a workflow to start a run with empty decisions.</p></div>
              <button className="button primary" disabled={busy} onClick={apply}><Play size={15} /> Apply workflow</button></div>
            <textarea id="workflow-json" rows={11} spellCheck={false} disabled={busy} value={draft} onChange={event => setDraft(event.target.value)} />
          </section>}

          <div className="details">
            <section className="panel" aria-labelledby="steps-heading">
              <div className="panel-heading"><div><h2 id="steps-heading">Workflow steps</h2><p>Steps listed in source order.</p></div><WorkflowIcon size={18} className="muted" /></div>
              <div className="table-wrap"><table><thead><tr><th scope="col">Step</th><th scope="col">Kind</th><th scope="col">Depends on</th><th scope="col">State</th></tr></thead>
                <tbody>{active?.workflow.steps.map(step => {
                  const state = states.get(step.id) ?? 'pending'
                  const Icon = stateIcons[state]
                  return <tr key={step.id}><th scope="row"><code>{step.id}</code></th><td>{step.kind}</td>
                    <td>{step.dependsOn.length ? step.dependsOn.map(id => <code className="dependency" key={id}>{id}</code>) : '—'}</td>
                    <td><span className={'state ' + state}><Icon size={13} />{stateLabels[state]}</span></td></tr>
                })}</tbody></table></div>
            </section>
            <section className="panel" aria-labelledby="events-heading">
              <div className="panel-heading"><div><h2 id="events-heading">Run events</h2><p>State transitions in execution order.</p></div><Activity size={18} className="muted" /></div>
              <ol className="events">{snapshot?.events.map(event => <li key={event.seq}>
                <span className={'event-marker ' + event.state}>{event.seq}</span>
                <div><code>{event.stepId}</code><span>{stateLabels[event.state]}</span></div>
              </li>)}</ol>
              <div className="event-footer"><ArrowDown size={14} /> End of snapshot</div>
            </section>
          </div>
        </main>
    </WorkspaceShell>
  )
}
