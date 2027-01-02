import type { ReleaseIntent } from './studio-types'
import { useEffect, useEffectEvent, useState } from 'react'

export type Handoff = {
  status: string
  prUrl: string
  revision?: string
  artifactRevision?: string
  external?: boolean
  environments?: string[]
  localDeployment?: { status: string }
  profileRevision?: string
  token?: string
  version?: string
  versionPath?: string
  tag?: string
  trigger?: 'git_tag' | 'github_workflow' | 'on_merge' | 'external'
  workflow?: string
  dispatchDefault?: boolean
  releaseBase?: string
  runUrl?: string
  evidence?: string
  nextVersion?: string
  nextTag?: string
  guideUrl?: string
  releasePr?: string
  releaseError?: string
  candidateCommit?: string
  mergeBase?: string
  deployApproval?: string
  releasePlan?: ReleaseIntent
}

const states: Record<string, string> = {
  'waiting-merge': 'Waiting for merge',
  unconfigured: 'No release profile configured',
  'version-bump': 'Release approval required',
  'release-preparing': 'Preparing the version change',
  'release-verifying': 'Verifying the release revision',
  'release-blocked': 'Release paused',
  'approval-required': 'Release approval required',
  requested: 'Release requested',
  'waiting-approval': 'Waiting for GitHub approval',
  'waiting-run': 'Waiting for release workflow',
  running: 'Release workflow running',
  failed: 'Release workflow failed',
  'waiting-artifact': 'Waiting for publication evidence',
  released: 'Release verified',
  'workflow-succeeded': 'Release workflow succeeded',
  'waiting-external': 'Waiting for external release evidence',
  recorded: 'External release evidence recorded',
  'ref-conflict': 'Release ref points to another commit',
}

const mergeStatuses: Record<string, string> = {
  queued: 'Deploy approved. Preparing the pull request.',
  'waiting-ready': 'Waiting for GitHub to confirm the pull request is ready.',
  'waiting-checks': 'Waiting for GitHub checks.',
  'checks-failed': 'GitHub checks failed. Waiting for a successful rerun.',
  'waiting-review': 'Waiting for required GitHub review.',
  'changes-requested': 'GitHub reviewers requested changes.',
  'commit-changed': 'The PR commit or target changed. Review a new candidate to continue.',
  'base-changed': 'The destination advanced. Build and review a fresh candidate to continue.',
  'github-blocked': 'GitHub is blocking the merge. Open the pull request for details.',
  retrying: 'Waiting to reconnect to GitHub.',
  closed: 'The pull request was closed.',
  cancelled: 'The workspace or candidate approval is no longer active.',
  merged: 'GitHub confirmed the merge.',
}

const methods = {
  git_tag: 'Version tag',
  github_workflow: 'GitHub Actions workflow dispatch',
  on_merge: 'Repository workflow on merge',
  external: 'External release',
}

export function completedHandoff(plan: Handoff | undefined, pr: string | undefined) {
  if (!plan || !pr || plan.prUrl !== pr || !plan.revision || plan.localDeployment) return
  if ((plan.status === 'released' || plan.status === 'recorded') && plan.evidence) return plan
  if (plan.status === 'workflow-succeeded' && plan.runUrl) return plan
}

export function ApprovalNotice({ plan }: { plan?: ReleaseIntent }) {
  if (plan?.reviewUnknown) return <> Studio could not check GitHub environment rules. A separate approval may be required.</>
  if (!plan?.reviewEnvironments?.length) return null
  return <> GitHub also requires reviewer approval for {plan.reviewEnvironments.join(', ')}. Studio will link to the workflow when it is ready.</>
}

export default function ReleaseHandoff({ ideaId, pr, busy, request, onPlan }: {
  onPlan: (plan: Handoff) => void
  ideaId: string
  pr: string
  busy: boolean
  request: (data: Record<string, unknown>, signal?: AbortSignal) => Promise<{ releaseHandoff?: Handoff; deployApproval?: { status: string } } | undefined>
}) {
  const [plan, setPlan] = useState<Handoff>()
  const notify = useEffectEvent(onPlan)
  useEffect(() => {
    if (plan) notify(plan)
  }, [plan])
  const [loadFailed, setLoadFailed] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [evidence, setEvidence] = useState('')
  async function read(signal?: AbortSignal) {
    const value = await request({ action: 'release-handoff-status', ideaId }, signal)
    if (!signal?.aborted) {
      setPlan(value?.releaseHandoff)
      setLoadFailed(!value?.releaseHandoff)
    }
  }
  const readOnMount = useEffectEvent(read)
  useEffect(() => {
    const controller = new AbortController()
    void readOnMount(controller.signal)
    return () => controller.abort()
  }, [ideaId, pr])
  const observing = ['waiting-merge', 'requested', 'waiting-approval', 'release-blocked', 'waiting-run', 'running', 'waiting-artifact', 'release-preparing', 'release-verifying'].includes(plan?.status ?? '')
  useEffect(() => {
    if (!observing || busy) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function refresh() {
      await readOnMount(controller.signal)
      if (!controller.signal.aborted) timer = setTimeout(refresh, 15000)
    }
    timer = setTimeout(refresh, 15000)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [observing, busy, ideaId, pr])

  async function act(action: string, fields: Record<string, unknown> = {}) {
    if (!plan?.token) return
    const data = await request({ action, ideaId, token: plan.token, revision: plan.revision, ...fields })
    setConfirm(false)
    if (data?.releaseHandoff) setPlan(data.releaseHandoff)
  }

  return <section className="studio-stage-section" aria-label="Release handoff">
    <h4>Release</h4>
    {plan ? <>
      <p role="status">{states[plan.status] ?? 'Release status unavailable'}</p>
      {plan.revision && <p>Merged revision <code>{plan.revision}</code></p>}
      {plan.trigger && <p>{methods[plan.trigger]}{plan.workflow && <> · <code>{plan.workflow}</code></>}</p>}
      {plan.status === 'waiting-merge' && (plan.deployApproval
        ? <p role="status">{mergeStatuses[plan.deployApproval] ?? 'Checking merge progress.'}</p>
        : plan.candidateCommit && plan.releasePlan ? <>
          <p>Approve commit <code>{plan.candidateCommit}</code> for <code>{plan.mergeBase}</code>. Studio will reuse the pull request and merge after GitHub’s requirements pass.
            {plan.releasePlan?.tag && <> This also approves release <code>{plan.releasePlan.tag}</code>.</>}
            {plan.releasePlan?.mode === 'workflow' && <> This also approves the <code>{plan.releasePlan.workflow}</code> release workflow.</>}
            <ApprovalNotice plan={plan.releasePlan} />
          </p>
          <button className="button primary" disabled={busy} onClick={async () => {
            const result = await request({ action: 'candidate-deploy-approve', ideaId, commit: plan.candidateCommit, releaseToken: plan.releasePlan?.token })
            if (result?.deployApproval) setPlan(current => current && { ...current, deployApproval: result.deployApproval?.status })
          }}>Approve deploy</button>
        </> : <p>Open the pull request on GitHub to review its merge status.</p>)}
      {plan.status === 'unconfigured' && <p>Add <code>.forgegentic/release.json</code> to the default branch to define this repository’s release process.</p>}
      {plan.status === 'version-bump' && (plan.nextVersion ? <>
        <p>Version <code>{plan.version}</code> is already in use. Studio will prepare <code>{plan.nextTag}</code>,
          wait for GitHub verification and merge, and publish the release from this work item.</p>
        <button className="button primary" disabled={busy}
          onClick={() => void act('release-handoff-version-approve')}>Approve release {plan.nextVersion}</button>
      </> : <p>This repo uses versioned releases. Follow its release process to update the version before publishing.</p>)}
      {plan.status === 'release-verifying' && plan.deployApproval &&
        <p>{mergeStatuses[plan.deployApproval] ?? 'Checking the release PR.'}</p>}
      {plan.status === 'waiting-approval' && <p>Review the {plan.environments?.join(', ')} deployment on GitHub. Studio checks for updates automatically.</p>}
      {plan.status === 'released' && plan.external && plan.artifactRevision && <p>
        Studio verified <code>{plan.tag}</code> from replacement commit <code>{plan.artifactRevision}</code>. No new release was started.
      </p>}
      {plan.releaseError && <p role="alert">{plan.releaseError}</p>}
      {plan.status === 'approval-required' && (confirm ? <div className="studio-form studio-decision">
        {plan.dispatchDefault
          ? <p>Run <code>{plan.workflow}</code> on <code>{plan.releaseBase}</code> with expected commit <code>{plan.revision}</code>{plan.tag && <> to publish <code>{plan.tag}</code></>}.</p>
          : <p>{plan.trigger === 'git_tag' ? 'Create release tag' : 'Dispatch the release workflow using the pinned tag'} <code>{plan.tag}</code> at <code>{plan.revision}</code>.</p>}
        <div className="actions">
          <button className="button" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
          <button className="button primary" disabled={busy} onClick={() => void act('release-handoff-start')}>
            {plan.trigger === 'git_tag' ? 'Approve tag and start release' : 'Approve and dispatch workflow'}
          </button>
        </div>
      </div> : <button className="button primary" disabled={busy} onClick={() => setConfirm(true)}>Review release plan</button>)}
      {plan.status === 'waiting-external' && <form className="studio-form" onSubmit={event => {
        event.preventDefault()
        void act('release-handoff-external', { evidence })
      }}>
        <label>External publication receipt<input type="url" value={evidence} required onChange={event => setEvidence(event.target.value)} /></label>
        <div className="actions"><button className="button" disabled={busy}>Record receipt</button></div>
      </form>}
      {plan.status === 'requested' && <p>Refresh to check whether GitHub has received the request and started the workflow.</p>}
      {plan.status === 'failed' && <p>Inspect the workflow run on GitHub before retrying it.</p>}
      {plan.status === 'workflow-succeeded' && <p>The matching workflow passed. This profile has no artifact requirement.</p>}
      {plan.status === 'released' && <p>The verified release is available.</p>}
      <div className="actions">
        {plan.guideUrl && <a className="wp-link" href={plan.guideUrl} target="_blank" rel="noreferrer">Open deployment guide</a>}
        {plan.releasePr && <a className="wp-link" href={plan.releasePr} target="_blank" rel="noreferrer">Open release pull request</a>}
        {plan.runUrl && <a className="wp-link" href={plan.runUrl} target="_blank" rel="noreferrer">{plan.status === 'waiting-approval' ? 'Review deployment on GitHub' : 'Open release workflow'}</a>}
        {plan.evidence && <a className="wp-link" href={plan.evidence} target="_blank" rel="noreferrer">Open release evidence</a>}
      </div>
    </> : <p role="status">{loadFailed ? 'Could not load repository release status.' : 'Checking repository release status…'}</p>}
    <button className="button" disabled={busy} onClick={() => { setConfirm(false); void read() }}>Refresh release status</button>
  </section>
}
