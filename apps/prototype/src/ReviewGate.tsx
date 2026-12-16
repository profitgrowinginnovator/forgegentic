import { useState } from 'react'
import type { Decision, Snapshot, Workflow } from './evaluate'

export function ReviewGate({ id, workflow, snapshot, busy, decide }: {
  id: string
  workflow: Workflow
  snapshot: Snapshot
  busy: boolean
  decide: (decision: Decision, feedback: string) => Promise<void>
}) {
  const [requestingChanges, setRequestingChanges] = useState(false)
  const [feedback, setFeedback] = useState('')
  const gate = workflow.steps.find(step => step.id === id)
  const evidence = snapshot.events.filter(event => gate?.dependsOn.includes(event.stepId))
  return <div className="gate-review">
    <h3>Review <code>{id}</code></h3>
    <details>
      <summary>Inspect candidate workflow</summary>
      <pre>{JSON.stringify(workflow, null, 2)}</pre>
    </details>
    <details>
      <summary>See prerequisite evidence</summary>
      {evidence.length ? <ul>{evidence.map(event =>
        <li key={event.seq}><code>{event.stepId}</code> · {event.state}</li>
      )}</ul> : <p>This gate has no prerequisites.</p>}
    </details>
    {requestingChanges ? <form onSubmit={async event => {
      event.preventDefault()
      if (feedback.trim()) await decide('reject', feedback.trim())
    }}>
      <label htmlFor={`feedback-${id}`}>What needs to change?</label>
      <textarea id={`feedback-${id}`} required maxLength={2000} rows={3} value={feedback}
        disabled={busy} onChange={event => setFeedback(event.target.value)} />
      <div className="actions">
        <button className="button" type="button" disabled={busy} onClick={() => setRequestingChanges(false)}>Cancel</button>
        <button className="button primary" aria-busy={busy} disabled={busy || !feedback.trim()}>Send change request</button>
      </div>
    </form> : <div className="actions">
      <button className="button" disabled={busy} onClick={() => setRequestingChanges(true)}>Request changes</button>
      <button className="button primary" disabled={busy} onClick={() => void decide('approve', '')}>Approve candidate</button>
    </div>}
  </div>
}
