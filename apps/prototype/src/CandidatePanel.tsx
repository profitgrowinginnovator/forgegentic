import BrowserReview, { type Evidence } from './BrowserReview'
import type { ReleaseIntent } from './studio-types'
import { CandidateDisclosure, type ContentKind, type ReviewContent } from './CandidateContent'
import CandidateReview from './CandidateReview'
import { useEffect, useEffectEvent, useState } from 'react'

export type Candidate = {
  browserReview?: Evidence
  run?: {
    cancelling?: boolean
    exceptions: { digest: string; task: string; expected: string; destination: string; reason: string; decision?: string }[]
    baseline: string; branch: string; paused: boolean
    budget: { workers: number; workerSeconds: number }
    tasks: { id: string; role: string; dependsOn: string[]; attempt: number; status: string; commit?: string
      integrated?: string; failure?: string; checks: { name: string; result: string }[] }[]
    events: { seq: number; kind: string; position?: number; attempt?: number; recorded_at: string }[]
  }
  status: string
  phase?: 'developing' | 'verifying'
  retryCommit?: string
  commit?: string
  changedPaths?: string[]
  documents?: string[]
  hasVerificationOutput?: boolean
  moreVerificationOutput?: boolean
  previousAttempt?: number
  history?: { previousAttempt: number; commit: string; feedback: string; path?: string }[]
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
  releasePlan?: ReleaseIntent
  publicationError?: string
  baseAdvanced?: boolean
  updatingBase?: boolean
  repository?: string
  base?: string
  head?: string
}

type CandidateResponse = { candidate?: Candidate; content?: ReviewContent }
type CandidateAction = Record<string, unknown>

export function isCandidateRunning(candidate?: Candidate) {
  return ['running', 'queued', 'pending'].includes(candidate?.status ?? '')
}

export default function CandidatePanel({
  ideaId, approved, prototypeFingerprint, configured, setupNeeded, initialCandidate, busy, mutate, openSettings,
  showVerification, showReview, verifierChecks, onVerifying, onStatus, onFiles,existing,revision,error,onRework, onIdeaRework, onPublished, deployment,
}: {
  ideaId: string
  approved: boolean
  initialCandidate?: Candidate
  configured: boolean
  setupNeeded: boolean
  prototypeFingerprint?: string
  busy: boolean
  mutate: (action: CandidateAction, signal?: AbortSignal) => Promise<CandidateResponse | undefined>
  openSettings: () => void
  showVerification: boolean
  showReview: boolean
  onIdeaRework: () => void
  onFiles:(note:string,files:File[])=>Promise<void>
  existing?:string[]
  revision?:number
  error?:string
  onRework: () => void
  onPublished: () => void
  deployment?: { approved: boolean; approve: () => Promise<boolean>; open: () => void }
  verifierChecks?: string[]
  onVerifying: () => void
  onStatus: (candidate?: Candidate) => void
}) {
  const [candidate, setCandidate] = useState<Candidate | undefined>(initialCandidate)
  const [review, setReview] = useState<Candidate>()
  const [reviewError, setReviewError] = useState(false)
  useEffect(() => { if (initialCandidate) setCandidate(initialCandidate) }, [initialCandidate])
  const running = isCandidateRunning(candidate)
  const canReview = ['passed', 'ready', 'verified'].includes(candidate?.status ?? '')
  const recentOutput = candidate?.checks?.trim()
  const pr = candidate?.pr?.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/)?.[0]
  const pollStatus = useEffectEvent(async (signal: AbortSignal) => {
    const result = (await mutate({ action: 'candidate-status', ideaId, includeBrowserReview:true }, signal))?.candidate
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
    if (candidate?.phase === 'verifying' && !canReview) reportVerification()
  }, [candidate?.phase, canReview])

  const fetchReview = useEffectEvent(async (signal: AbortSignal) => {
    const result = (await mutate({ action: 'candidate-review', ideaId }, signal))?.candidate
    if (signal.aborted) return
    if (result?.baseAdvanced && result.commit) {
      await perform('candidate-refresh', { commit: result.commit })
      return
    }
    if (result?.commit) setReview(result)
    else setReviewError(true)
  })
  const reviewCommit = candidate?.commit
  useEffect(() => {
    if (!approved || !showReview || !canReview || !reviewCommit || candidate?.run) return
    const controller = new AbortController()
    void fetchReview(controller.signal)
    return () => controller.abort()
  }, [approved, showReview, canReview, reviewCommit, Boolean(candidate?.run)])

  async function loadReview(previousAttempt?: number) {
    const result = (await mutate({ action: 'candidate-review', ideaId, previousAttempt }))?.candidate
    if (result?.baseAdvanced && result.commit && previousAttempt === undefined) {
      await perform('candidate-refresh', { commit: result.commit })
      return
    }
    if (result?.commit) { setReview(result); setReviewError(false) }
  }

  async function loadContent(target: Candidate, kind: ContentKind, path: string | undefined, signal: AbortSignal) {
    return (await mutate({ action: 'candidate-content', ideaId, commit: target.commit, attempt: target.attempt,
      previousAttempt: target.previousAttempt, kind, path }, signal))?.content
  }

  async function perform(action: string, fields: CandidateAction = {}) {
    const result = (await mutate({ action, ideaId, ...fields }))?.candidate
    if (!result) {
      if (action === 'candidate-refresh') setReviewError(true)
      return
    }
    setCandidate(result)
    if (result.updatingBase && isCandidateRunning(result)) {
      setReview(undefined)
      setReviewError(false)
      onRework()
      return
    }
    if (action === 'candidate-deploy-approve' && result.pr) {
      setReview(current => current && { ...current, pr: result.pr })
      onPublished()
    }
    if (action === 'candidate-start' || action === 'candidate-rework') {
      setReview(undefined)
      setReviewError(false)
      if (fields.reverify) onVerifying()
      else if (action === 'candidate-rework' || showVerification) onRework()
    }
  }

  if (showReview && approved && canReview && !candidate?.run) {
    if (review?.commit && (review.commit === reviewCommit || review.previousAttempt !== undefined)) {
      return <CandidateReview {...{onFiles,existing,revision,error}} key={review.previousAttempt ?? review.commit} candidate={review} busy={busy} deployment={deployment}
        onHistory={loadReview} loadContent={(kind, path, signal) => loadContent(review, kind, path, signal)}
        onRework={(feedback, path) => perform('candidate-rework', { commit: review.commit, feedback, path })}
        onPublish={() => perform('candidate-deploy-approve', { approvalKey: review.approvalKey, commit: review.commit, releaseToken: review.releasePlan?.token })} />
    }
    return <section className="studio-stage-section" aria-label="Candidate review">
      <h3>Review verified changes</h3>
      <p role="status">{reviewError ? 'The review details could not be loaded.' : 'Loading the verified candidate…'}</p>
      {reviewError && <button className="button" disabled={busy} onClick={() => void loadReview()}>Retry loading review</button>}
    </section>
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
      {showVerification && candidate?.browserReview && <BrowserReview key={candidate.browserReview.commit} evidence={candidate.browserReview}/>}
      {candidate?.run && <section className="planned-run">
        <h4>Task graph</h4>
        <p>{candidate.run.branch} · Baseline <code>{candidate.run.baseline}</code></p>
        <p>Worker budget · {candidate.run.budget.workers} slots · {candidate.run.budget.workerSeconds} seconds</p>
        {candidate.run.cancelling && running && <p>Cancellation requested. Waiting for active workers.</p>}
        {running && !candidate.run.cancelling && <div className="actions">
          <button className="button" disabled={busy} onClick={() => void perform(candidate.run?.paused ? 'candidate-resume' : 'candidate-pause')}>
            {candidate.run.paused ? 'Resume' : 'Pause'}</button>
          <button className="button" disabled={busy} onClick={() => void perform('candidate-cancel')}>Cancel run</button>
        </div>}
        {candidate.run.paused && <p>New dispatches paused. In-flight tasks can finish.</p>}
        {candidate.run.tasks.map(task => <details key={task.id} open>
          <summary>{task.id} · {task.role} · {task.status} · Attempt {task.attempt}</summary>
          <p>Depends on {task.dependsOn.join(', ') || 'no other task'}</p>
          {task.commit && <p>Candidate <code>{task.commit}</code></p>}
          {task.integrated && <p>Integrated <code>{task.integrated}</code></p>}
          {task.checks.map((check, index) => <p key={index}>{check.name} · {check.result}</p>)}
          {task.failure && <p role="alert">Integration blocked · {task.failure}</p>}
        </details>)}
        <h4>Exceptions</h4>
        {candidate.run.exceptions.map(item => <section key={item.digest}>
          <p>{item.task} · {item.reason} · Expected <code>{item.expected}</code> · Observed <code>{item.destination}</code></p>
          <p>Evidence <code>{item.digest}</code></p>
          {item.decision ? <p>Recorded decision · {item.decision}</p> : <>
            <p>Publication stays blocked. A new destination requires separate authorization.</p>
            <div className="actions">{['hold', 'reject'].map(decision => <button key={decision} className="button"
              disabled={busy} onClick={() => void perform('candidate-exception', { digest: item.digest, decision })}>
              {decision === 'hold' ? 'Accept hold' : 'Reject candidate'}</button>)}</div>
          </>}
        </section>)}
        <h4>Recent activity</h4>
        <ol>{candidate.run.events.map(event => <li key={event.seq} value={event.seq}>
          {event.recorded_at} · {event.kind} {event.position != null && candidate.run?.tasks[event.position]?.id}
        </li>)}</ol>
      </section>}
      {approved && !running && !candidate?.run && !showVerification && !showReview && <div className="studio-form">
        <div className="actions">
          <button className="button primary" disabled={busy || running || !prototypeFingerprint}
            onClick={() => void perform('candidate-start', { prototypeFingerprint })}>
            {candidate && candidate.status !== 'idle' ? 'Build a new candidate' : 'Build approved prototype'}</button>
          <button className="button" disabled={busy} onClick={() => void perform('candidate-status', {includeBrowserReview:true})}>Refresh candidate</button>
        </div>
      </div>}
      {candidate && <>
        <p role="status">{running
          ? candidate.phase === 'verifying' ? 'Running verification checks' : 'Developing candidate'
          : candidate.status === 'failed' ? candidate.phase === 'verifying' ? 'Verification failed' : 'Build failed'
            : `Candidate status · ${candidate.status}`}{candidate.attempt && candidate.attempt > 1 && <> · Attempt {candidate.attempt}</>}
          {candidate.commit && <> · <code>{candidate.commit}</code></>}</p>
        {running && candidate.updatingBase && <p>The default branch changed. Studio is integrating your verified work with the latest changes. Review the new build before deploying.</p>}
        {!showVerification && (candidate.progress?.length || candidate.files?.length ? <section aria-label="Build progress">
          <h4>Recent build activity</h4>
          {Boolean(candidate.progress?.length) && <ul>{candidate.progress?.map(message => <li key={message}>{message}</li>)}</ul>}
          {Boolean(candidate.files?.length) && <>
            <p>{candidate.fileCount} {candidate.fileCount === 1 ? 'file changed' : 'files changed'}</p>
            <ul>{candidate.files?.map(file => <li key={file.path}>{file.change} <code>{file.path}</code></li>)}</ul>
          </>}
        </section> : running && candidate.phase !== 'verifying' && <p>{candidate.activity ?? 'Preparing the implementation'}</p>)}
        {candidate.failure && <p role="alert" className="error">{candidate.failure}</p>}
        {approved && showVerification && candidate.status === 'failed' && !candidate.run && !pr &&
          <section aria-label="Verification recovery">
            <p>{candidate.retryCommit
              ? 'Retry checks on the saved candidate without changing its code, or start a fresh build with the failure details.'
              : 'Start a fresh build with the previous failure details. Studio keeps earlier attempts and runs verification again.'}</p>
            <div className="actions">
              {candidate.retryCommit && <button className="button primary" disabled={busy || !prototypeFingerprint}
                onClick={() => void perform('candidate-start', { prototypeFingerprint, reverify: candidate.retryCommit })}>Retry verification</button>}
              <button className={candidate.retryCommit ? 'button' : 'button primary'} disabled={busy || !prototypeFingerprint}
                onClick={() => void perform('candidate-start', { prototypeFingerprint })}>Fix and rebuild</button>
              <button className="button" disabled={busy} onClick={openSettings}>Verification settings</button>
              <button className="button" disabled={busy} onClick={onIdeaRework}>Rework idea</button>
            </div>
          </section>}
        {candidate.status === 'review-blocked' && <p>This candidate changes protected project configuration.</p>}
        {showVerification && candidate.phase === 'verifying' && recentOutput && <section aria-label="Recent verification output">
          <h4>Latest verification output</h4>
          <pre className="studio-run-output">{recentOutput}</pre>
          {candidate.moreVerificationOutput && <CandidateDisclosure key={candidate.attempt}
            label="More verification output" kind="verification" load={(kind, path, signal) => loadContent(candidate, kind, path, signal)} />}
        </section>}
        {pr && <p><a href={pr} target="_blank" rel="noreferrer">Open pull request</a></p>}
      </>}
    </>}
  </section>
}
