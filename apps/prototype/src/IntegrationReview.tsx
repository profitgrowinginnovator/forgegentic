import { useEffect, useState } from 'react'
import { ClipboardCheck } from 'lucide-react'
import WorkspaceShell from './WorkspaceShell'

type Task = {
  id: string; status: string; attempt: number; brief: string; depends_on: string[]
  candidate?: { snapshot: { base: string; commit: string; tree: string; files: string[] }; acceptance: string }
  key?: string; proposal?: { expected: string; scope: string[] }
  decision?: { action: string; feedback: string }; integration_error?: string
  integrated?: string; diff?: string; diff_truncated?: boolean
  worker_log?: string; worker_stderr?: string; acceptance_log?: string; acceptance_stderr?: string
  verification_log?: string; verification_stderr?: string
}
type Run = { repository: string; branch: string; tasks: Task[] }
const logs = {
  worker_log: 'Worker activity', worker_stderr: 'Worker diagnostics',
  acceptance_log: 'Independent acceptance', acceptance_stderr: 'Acceptance diagnostics',
  verification_log: 'Post-integration verification', verification_stderr: 'Verification diagnostics',
} as const

export default function IntegrationReview({ taskId }: { taskId: string | null }) {
  const [run, setRun] = useState<Run>()
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(taskId)
  const [rejecting, setRejecting] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [submittedKey, setSubmittedKey] = useState('')
  const task = run?.tasks.find(item => item.id === selected) ?? run?.tasks[0]
  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      try {
        const response = await fetch('/api/v1/integration', { signal: controller.signal })
        if (!response.ok) throw new Error('Integration run unavailable.')
        setRun(await response.json())
        setLoadError('')
      } catch {
        if (!controller.signal.aborted) setLoadError('Integration run unavailable.')
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 2000)
      }
    }
    void refresh()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [])
  async function decide(action: 'approve' | 'reject') {
    if (!task?.key) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/v1/integration', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task: task.id, key: task.key, action, feedback }),
      })
      if (!response.ok) throw new Error((await response.json()).error || 'Decision could not be saved.')
      setSubmittedKey(task.key)
      setRejecting(false)
      setFeedback('')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Decision could not be saved.')
    } finally {
      setBusy(false)
    }
  }
  return <WorkspaceShell review onExample={() => location.assign('/?workflow=example')} onLifecycle={() => location.assign('/?workflow=lifecycle')}>
    <main>
      <div className="page-heading"><div><h1>Integration review</h1>
        {run && <p>Destination <code>{run.branch}</code> in <code>{run.repository}</code></p>}</div></div>
      {(error || loadError) && <p className="error" role="alert">{error || loadError}</p>}
      {run && <section className="panel" aria-labelledby="integration-tasks">
        <div className="panel-heading"><h2 id="integration-tasks">Workflow tasks</h2></div>
        <div className="table-wrap">
          <table><thead><tr><th>Task</th><th>State</th><th>Attempt</th><th>Waiting for</th></tr></thead>
            <tbody>{run.tasks.map(item => <tr key={item.id}>
              <th scope="row"><button className="button" aria-pressed={item.id === task?.id} onClick={() => {
                setSelected(item.id); setRejecting(false); setFeedback(''); setError('')
              }}>{item.id}</button></th>
              <td>{item.status === 'passed' ? item.decision?.action === 'approve' ? 'Approval recorded' : 'Accepted · awaiting integration' : item.status}</td>
              <td>{item.attempt || '—'}</td>
              <td>{item.depends_on.map(id => run.tasks.find(parent => parent.id === id))
                .filter(parent => parent && !parent.integrated)
                .map(parent => `${parent!.id} (${parent!.status})`).join(', ') || '—'}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>}
      {task && <><div className="details">
        <section className="panel" aria-labelledby="integration-diff">
          <div className="panel-heading"><h2 id="integration-diff">{task.id} · Candidate changes</h2></div>
          <div className="review-panel-body">
            <p className="review-brief">{task.brief}</p>
            {task.candidate && <>
              <p>Candidate <code>{task.candidate.snapshot.commit}</code></p>
              <p>Base <code>{task.candidate.snapshot.base}</code></p>
              <p>Independent acceptance SHA-256 <code>{task.candidate.acceptance}</code></p>
              <ul>{task.candidate.snapshot.files.map(file => <li key={file}><code>{file}</code></li>)}</ul>
            </>}
            {task.diff && <pre tabIndex={0} aria-label="Candidate diff">{task.diff}</pre>}
            {task.diff_truncated && <p>Diff exceeds the local review limit. Integration approval is unavailable here.</p>}
          </div>
        </section>
        <section className="panel" aria-labelledby="integration-evidence">
          <div className="panel-heading"><h2 id="integration-evidence">Execution evidence</h2></div>
          <div className="review-panel-body gate-review">
            <p>Status <strong>{task.status}</strong> · Attempt {task.attempt || '—'}</p>
            {Object.entries(logs).map(([key, label]) => <details key={key}>
              <summary>{label}</summary>
              <pre tabIndex={0}>{task[key as keyof typeof logs] || 'No output recorded.'}</pre>
            </details>)}
            {task.integrated && <p>Integration commit <code>{task.integrated}</code></p>}
          </div>
        </section>
      </div>
      <section className="approval" aria-labelledby="integration-decision">
        <div className="approval-icon"><ClipboardCheck size={20} /></div>
        <div className="approval-body">
          <h2 id="integration-decision">Integration decision</h2>
          {task.proposal && <><p>Expected destination head <code>{task.proposal.expected}</code></p>
            <p>Scope <code>{task.proposal.scope.join(', ')}</code></p>
            <p>Approval permits Forgentic to publish this candidate to <code>{run?.branch}</code> after post-integration checks pass.</p></>}
          {task.integration_error && <p role="alert">{task.integration_error}</p>}
          {task.decision && <p>Decision recorded: {task.decision.action}{task.decision.feedback && ` · ${task.decision.feedback}`}</p>}
          {task.key === submittedKey && !task.decision && <p role="status">Decision recorded. Waiting for Forgentic.</p>}
          {task.key && task.key !== submittedKey && !task.decision && !task.integration_error && <div className="gate-review">
            {rejecting ? <form onSubmit={event => { event.preventDefault(); if (feedback.trim()) void decide('reject') }}>
              <label htmlFor="integration-feedback">What needs to change?</label>
              <textarea id="integration-feedback" value={feedback} required maxLength={2000} onChange={event => setFeedback(event.target.value)} />
              <div className="actions">
                <button type="button" className="button" disabled={busy} onClick={() => setRejecting(false)}>Cancel</button>
                <button className="button primary" aria-busy={busy} disabled={busy || !feedback.trim()}>Reject integration</button>
              </div>
            </form> : <div className="actions">
              <button className="button" disabled={busy} onClick={() => setRejecting(true)}>Request changes</button>
              <button className="button primary" disabled={busy} onClick={() => void decide('approve')}>Approve integration</button>
            </div>}
          </div>}
        </div>
      </section></>}
    </main>
  </WorkspaceShell>
}
