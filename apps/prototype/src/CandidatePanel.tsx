import { useEffect, useState } from 'react'

export type Candidate = {
  status: string
  commit?: string
  diff?: string
  checks?: unknown
  pr?: string
  approvalKey?: string
  repository?: string
  base?: string
  head?: string
}

type CandidateResponse = { candidate?: Candidate }
type CandidateAction = Record<string, unknown>

export default function CandidatePanel({ ideaId, approved, prototypeFingerprint, configured, initialCandidate, busy, mutate }: {
  ideaId: string
  approved: boolean
  initialCandidate?: Candidate
  configured: boolean
  prototypeFingerprint?: string
  busy: boolean
  mutate: (action: CandidateAction) => Promise<CandidateResponse | undefined>
}) {
  const [scope, setScope] = useState('')
  const [candidate, setCandidate] = useState<Candidate | undefined>(initialCandidate)
  const [review, setReview] = useState<Candidate>()
  const [accepted, setAccepted] = useState(false)
  useEffect(() => { if (initialCandidate) setCandidate(initialCandidate) }, [initialCandidate])
  const paths = scope.split('\n').map(path => path.trim()).filter(Boolean)
  const running = ['running', 'queued', 'pending'].includes(candidate?.status ?? '')
  const canReview = ['passed', 'ready', 'verified'].includes(candidate?.status ?? '')
  const canPublish = Boolean(accepted && review?.approvalKey && review.commit && review.commit === candidate?.commit)
  const pr = candidate?.pr?.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/)?.[0]

  async function perform(action: string, fields: CandidateAction = {}) {
    setAccepted(false)
    setReview(undefined)
    const result = (await mutate({ action, ideaId, ...fields }))?.candidate
    if (!result) return
    setCandidate(result)
    if (action === 'candidate-review' && result.approvalKey && result.commit) setReview(result)
  }

  return <section className="studio-stage-section" aria-label="Development candidate">
    <h3>Development candidate</h3>
    {!configured ? <p>The local operator must configure a trusted candidate verifier to enable development builds.</p> : <>
      {!approved && <p>Approve the interactive prototype revision before building a candidate.</p>}
      {approved && <div className="studio-form">
        <label>Allowed repository paths<textarea rows={3} value={scope} onChange={event => {
          setScope(event.target.value)
          setAccepted(false)
          setReview(undefined)
        }} placeholder="One repository-relative path per line" /></label>
        <div className="actions">
          <button className="button primary" disabled={busy || running || !paths.length || !prototypeFingerprint}
            onClick={() => void perform('candidate-start', { scope: paths, prototypeFingerprint })}>
            {candidate && candidate.status !== 'idle' ? 'Build a new candidate' : 'Build approved prototype'}</button>
          <button className="button" disabled={busy} onClick={() => void perform('candidate-status')}>Refresh candidate</button>
        </div>
      </div>}
      {candidate && <>
        <p role="status">Candidate status · {candidate.status}{candidate.commit && <> · <code>{candidate.commit}</code></>}</p>
        {candidate.status === 'review-blocked' && <p>This candidate changes protected project configuration or exceeds the review diff limit.</p>}
        {candidate.checks != null && <details><summary>Acceptance checks</summary><pre>{typeof candidate.checks === 'string'
          ? candidate.checks : JSON.stringify(candidate.checks, null, 2)}</pre></details>}
        {approved && canReview && !pr && <button className="button" disabled={busy}
          onClick={() => void perform('candidate-review')}>Review exact candidate</button>}
        {pr && <p><a href={pr} target="_blank" rel="noreferrer">Open draft pull request</a></p>}
      </>}
      {approved && review?.commit && <>
        <dl>
          <dt>Commit to publish</dt><dd><code>{review.commit}</code></dd>
          {review.repository && <><dt>GitHub repository</dt><dd>{review.repository}</dd></>}
          {review.base && <><dt>Base branch</dt><dd><code>{review.base}</code></dd></>}
          {review.head && <><dt>Candidate branch</dt><dd><code>{review.head}</code></dd></>}
        </dl>
        {review.diff && <details open><summary>Candidate diff</summary><pre>{review.diff}</pre></details>}
        <label><input type="checkbox" checked={accepted} disabled={busy}
          onChange={event => setAccepted(event.target.checked)} /> Approve this exact commit for a draft pull request.</label>
        <button className="button primary" disabled={busy || !canPublish} onClick={() => {
          if (canPublish) void perform('candidate-publish', { approvalKey: review.approvalKey, commit: review.commit })
        }}>Publish draft pull request</button>
      </>}
    </>}
  </section>
}
