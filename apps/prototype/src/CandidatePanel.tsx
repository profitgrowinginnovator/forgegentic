import { useEffect, useEffectEvent, useState } from 'react'

export type Candidate = {
  status: string
  phase?: 'developing' | 'verifying'
  commit?: string
  diff?: string
  checks?: string
  checkResults?: Partial<Record<'code' | 'functional' | 'security' | 'performance', 'running' | 'passed' | 'failed'>>
  attempt?: number
  activity?: string
  progress?: string[]
  files?: { path: string; change: string }[]
  fileCount?: number
  failure?: string
  pr?: string
  approvalKey?: string
  repository?: string
  base?: string
  head?: string
}

type CandidateResponse = { candidate?: Candidate }
type CandidateAction = Record<string, unknown>

export function isCandidateRunning(candidate?: Candidate) {
  return ['running', 'queued', 'pending'].includes(candidate?.status ?? '')
}

export default function CandidatePanel({
  ideaId, approved, prototypeFingerprint, configured, setupNeeded, projectScope, initialCandidate, busy, mutate, openSettings,
  showVerification, verifierChecks, onVerifying, onStatus,
}: {
  ideaId: string
  approved: boolean
  initialCandidate?: Candidate
  configured: boolean
  setupNeeded: boolean
  projectScope: boolean
  prototypeFingerprint?: string
  busy: boolean
  mutate: (action: CandidateAction, signal?: AbortSignal) => Promise<CandidateResponse | undefined>
  openSettings: () => void
  showVerification: boolean
  verifierChecks?: string[]
  onVerifying: () => void
  onStatus: (candidate?: Candidate) => void
}) {
  const [scope, setScope] = useState('')
  const [candidate, setCandidate] = useState<Candidate | undefined>(initialCandidate)
  const [review, setReview] = useState<Candidate>()
  const [accepted, setAccepted] = useState(false)
  useEffect(() => { if (initialCandidate) setCandidate(initialCandidate) }, [initialCandidate])
  const paths = scope.split('\n').map(path => path.trim()).filter(Boolean)
  const running = isCandidateRunning(candidate)
  const canReview = ['passed', 'ready', 'verified'].includes(candidate?.status ?? '')
  const verificationOutput = candidate?.checks?.trim()
  const outputLines = verificationOutput?.split(/\r?\n/).filter(line => line.trim()) ?? []
  const recentOutput = outputLines.slice(-8).join('\n')
  const canPublish = Boolean(accepted && review?.approvalKey && review.commit && review.commit === candidate?.commit)
  const pr = candidate?.pr?.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/)?.[0]
  const pollStatus = useEffectEvent(async (signal: AbortSignal) => {
    const result = (await mutate({ action: 'candidate-status', ideaId }, signal))?.candidate
    if (result && !signal.aborted) setCandidate(result)
  })
  useEffect(() => {
    if (!approved || !configured || busy || (candidate && !running)) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function poll() {
      await pollStatus(controller.signal)
      if (!controller.signal.aborted) timer = setTimeout(poll, 2000)
    }
    timer = setTimeout(poll, candidate ? 2000 : 0)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [approved, configured, busy, ideaId, candidate?.status, running])
  const reportVerification = useEffectEvent(onVerifying)
  const reportStatus = useEffectEvent(onStatus)
  useEffect(() => { reportStatus(candidate) }, [candidate])
  useEffect(() => {
    if (candidate?.phase === 'verifying' || canReview) reportVerification()
  }, [candidate?.phase, canReview])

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
    {!configured && !setupNeeded ? <>
      <p>Build is blocked until this workspace has an approved verifier.</p>
      <button className="button primary" onClick={openSettings}>Open verification settings</button>
    </> : <>
      {!approved && <p>Approve the interactive prototype revision before building a candidate.</p>}
      {showVerification && <>
        <p>Forgegentic runs the workspace’s configured checks on the frozen candidate commit.</p>
        {candidate?.checkResults ? <ul aria-label="Verification results">
          {([['code', 'Code tests'], ['functional', 'Functional tests'], ['security', 'Security checks'], ['performance', 'Performance tests']] as const).map(([id, name]) =>
            <li key={id}>{name} · {candidate.checkResults?.[id] ?? 'Waiting'}</li>)}
        </ul> : Boolean(verifierChecks?.length) && <ul>{verifierChecks?.map(check => <li key={check}><code>{check}</code></li>)}</ul>}
      </>}
      {approved && !running && !showVerification && <div className="studio-form">
        {!projectScope && <label>Allowed repository paths<textarea rows={3} value={scope} onChange={event => {
          setScope(event.target.value)
          setAccepted(false)
          setReview(undefined)
        }} placeholder="One repository-relative path per line" /></label>}
        <div className="actions">
          <button className="button primary" disabled={busy || running || (!projectScope && !paths.length) || !prototypeFingerprint}
            onClick={() => void perform('candidate-start', { ...(projectScope ? { projectScope } : { scope: paths }), prototypeFingerprint })}>
            {candidate && candidate.status !== 'idle' ? 'Build a new candidate' : 'Build approved prototype'}</button>
          <button className="button" disabled={busy} onClick={() => void perform('candidate-status')}>Refresh candidate</button>
        </div>
      </div>}
      {candidate && <>
        <p role="status">{running
          ? candidate.phase === 'verifying' ? 'Running verification checks' : 'Developing candidate'
          : candidate.status === 'failed' ? candidate.phase === 'verifying' ? 'Verification failed' : 'Build failed'
            : `Candidate status · ${candidate.status}`}{candidate.attempt && candidate.attempt > 1 && <> · Attempt {candidate.attempt}</>}
          {candidate.commit && <> · <code>{candidate.commit}</code></>}</p>
        {!showVerification && (candidate.progress?.length || candidate.files?.length ? <section aria-label="Build progress">
          <h4>Recent build activity</h4>
          {Boolean(candidate.progress?.length) && <ul>{candidate.progress?.map(message => <li key={message}>{message}</li>)}</ul>}
          {Boolean(candidate.files?.length) && <>
            <p>{candidate.fileCount} {candidate.fileCount === 1 ? 'file changed' : 'files changed'}</p>
            <ul>{candidate.files?.map(file => <li key={file.path}>{file.change} <code>{file.path}</code></li>)}</ul>
          </>}
        </section> : running && candidate.phase !== 'verifying' && <p>{candidate.activity ?? 'Preparing the implementation'}</p>)}
        {candidate.failure && <p role="alert" className="error">{candidate.failure}</p>}
        {candidate.status === 'review-blocked' && <p>This candidate changes protected project configuration or exceeds the review diff limit.</p>}
        {showVerification && candidate.phase === 'verifying' && recentOutput && <section aria-label="Recent verification output">
          <h4>Latest verification output</h4>
          <pre className="studio-run-output">{recentOutput}</pre>
          {outputLines.length > 8 && <details><summary>More verification output</summary>
            <pre className="studio-run-output">{verificationOutput}</pre>
          </details>}
        </section>}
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
