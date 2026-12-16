import { useEffect, useState } from 'react'
import { Check, ClipboardCheck, FileCode2, X } from 'lucide-react'
import WorkspaceShell from './WorkspaceShell'

type Decision = 'approve' | 'request_changes'
type Evidence = {
  digest: string
  brief: string
  candidate: {
    id: string
    baseline: string
    attempt: number
    diff: string
    untracked: { path: string; contents: string }[]
    acceptance: { outcome: string; stdout: string; stderr: string }
  }
  review?: { decision: Decision; feedback: string }
}

export default function RunReview({ task }: { task: string | null }) {
  const [evidence, setEvidence] = useState<Evidence>()
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [requesting, setRequesting] = useState(false)
  const [busy, setBusy] = useState(false)
  const url = task ? '/api/v1/review?' + new URLSearchParams({ task }) : '/api/v1/review'

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const response = await fetch(url, { signal: controller.signal })
        if (!response.ok) throw new Error()
        setEvidence(await response.json())
      } catch {
        if (!controller.signal.aborted) setError('No reviewable candidate is available for this task.')
      }
    })()
    return () => controller.abort()
  }, [url])

  async function decide(decision: Decision) {
    if (!evidence) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ digest: evidence.digest, decision, feedback }),
      })
      if (response.status === 409) {
        setError('The candidate or its decision changed. Refresh and review the latest evidence.')
        return
      }
      if (!response.ok) throw new Error()
      setEvidence(await response.json())
    } catch {
      setError('The decision could not be saved. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const candidate = evidence?.candidate
  const status = evidence?.review?.decision === 'approve' ? 'Approved'
    : evidence?.review?.decision === 'request_changes' ? 'Changes requested' : 'Awaiting approval'
  return <WorkspaceShell review onExample={() => location.assign('/?workflow=example')}
    onLifecycle={() => location.assign('/?workflow=lifecycle')}>
    <main>
      <div className="page-heading"><div>
        <h1>{candidate ? `Review ${candidate.id}` : 'Candidate review'}</h1>
        <p>Inspect the files produced by this attempt and the independent check before deciding.</p>
      </div></div>
      {error && <p role="alert" className="error">{error}</p>}
      {!candidate && !error && <p role="status">Loading candidate evidence…</p>}
      {candidate && evidence && <>
        <div className="summary" aria-label="Candidate summary">
          <div><small>Review status</small><strong>{status}</strong></div>
          <div><small>Independent acceptance</small><strong>{candidate.acceptance.outcome}</strong></div>
          <div><small>Attempt</small><strong>{candidate.attempt}</strong></div>
          <div><small>Baseline</small><strong><code>{candidate.baseline.slice(0, 12)}</code></strong></div>
        </div>

        <div className="details">
          <section className="panel" aria-labelledby="review-changes">
            <div className="panel-heading"><div><h2 id="review-changes">Files changed</h2>
              <p>Output in this candidate checkout</p></div><FileCode2 size={18} className="muted" /></div>
            <div className="review-panel-body">
              {candidate.untracked.map(artifact => <article className="review-file" key={artifact.path}>
                <h3><code>{artifact.path}</code> <span className="state succeeded">Added</span></h3>
                <pre tabIndex={0} aria-label={`Contents of ${artifact.path}`}><code>{artifact.contents || '(empty file)'}</code></pre>
              </article>)}
              {candidate.diff && <article className="review-file">
                <h3>Tracked file diff</h3>
                <pre tabIndex={0} aria-label="Tracked file diff"><code>{candidate.diff.split('\n').map((line, index) => {
                  const kind = line.startsWith('+') && !line.startsWith('+++') ? 'added'
                    : line.startsWith('-') && !line.startsWith('---') ? 'removed' : ''
                  return <span className={kind || undefined} key={index}>{line}{'\n'}</span>
                })}</code></pre>
              </article>}
              {!candidate.diff && !candidate.untracked.length && <p>No changed files.</p>}
            </div>
          </section>
          <section className="panel" aria-labelledby="review-evidence">
            <div className="panel-heading"><div><h2 id="review-evidence">Review evidence</h2>
              <p>Task brief and check output</p></div><ClipboardCheck size={18} className="muted" /></div>
            <div className="review-panel-body">
              <h3>Task brief</h3>
              <p className="review-brief">{evidence.brief}</p>
              <h3>Independent acceptance</h3>
              <p><span className="state succeeded"><Check size={13} /> Passed</span></p>
              {candidate.acceptance.stdout && <pre tabIndex={0} aria-label="Acceptance standard output">{candidate.acceptance.stdout}</pre>}
              {candidate.acceptance.stderr && <pre tabIndex={0} aria-label="Acceptance standard error">{candidate.acceptance.stderr}</pre>}
              {!candidate.acceptance.stdout && !candidate.acceptance.stderr && <p className="muted">The check recorded no output.</p>}
            </div>
          </section>
        </div>

        <section className="approval" aria-labelledby="review-decision">
          <div className="approval-icon"><ClipboardCheck size={20} /></div>
          <div className="approval-body">
            <h2 id="review-decision">Review decision</h2>
            <p>Decide on the files shown above for <code>{candidate.id}</code>, attempt {candidate.attempt}.</p>
            <div className="gate-review">
              {evidence.review ? <div role="status">
                <h3>{evidence.review.decision === 'approve' ? 'Candidate approved' : 'Changes requested'}</h3>
                {evidence.review.feedback && <p>{evidence.review.feedback}</p>}
                {evidence.review.decision === 'request_changes' && <p>Waiting for a revised candidate.</p>}
              </div> : requesting ? <form onSubmit={event => {
                event.preventDefault()
                if (feedback.trim()) void decide('request_changes')
              }}>
                <label htmlFor="run-feedback">What needs to change?</label>
                <textarea id="run-feedback" value={feedback} onChange={event => setFeedback(event.target.value)}
                  maxLength={2000} rows={3} required disabled={busy} />
                <div className="actions">
                  <button className="button" type="button" disabled={busy} onClick={() => setRequesting(false)}>Cancel</button>
                  <button className="button primary" aria-busy={busy} disabled={busy || !feedback.trim()}>Send change request</button>
                </div>
              </form> : <div className="actions">
                <button className="button" disabled={busy} onClick={() => setRequesting(true)}><X size={15} /> Request changes</button>
                <button className="button primary" disabled={busy} onClick={() => void decide('approve')}><Check size={15} /> Approve candidate</button>
              </div>}
            </div>
          </div>
        </section>
      </>}
    </main>
  </WorkspaceShell>
}
