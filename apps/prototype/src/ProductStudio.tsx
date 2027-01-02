import AcceptanceReview, { type Acceptance } from './AcceptanceReview'
import { MissionDetails, useMissions, type Mission } from './MissionStatus'
import ExtensionProfile from "./ExtensionProfile"
import DiscoveryForm from './DiscoveryForm'
import { Backlog, Evolve, inBacklog } from './IdeaPlanning'
import { FilePicker, encodeFile, uploads } from './Attachments'
import ChangeRequest from './ChangeRequest'
import PrototypeReview from './PrototypeReview'
import { Lightbulb, Search, PanelsTopLeft, Hammer, ShieldCheck, ClipboardCheck, Rocket, Activity, Wrench, Sprout, ListOrdered } from 'lucide-react'
const icons={Idea:Lightbulb,Discover:Search,Prototype:PanelsTopLeft,Build:Hammer,Verify:ShieldCheck,Review:ClipboardCheck,Deploy:Rocket,Operate:Activity,Maintain:Wrench,Evolve:Sprout}
import ReleaseHandoff, { completedHandoff, type Handoff } from './ReleaseHandoff'
import VerifierSettings, { type Verifier } from './VerifierSettings'
import { useContext, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRight, Check, ChevronDown, ChevronRight, Circle, Clock3, GitBranch, Plus, RotateCcw, Square } from 'lucide-react'
import { StudioNavigation, workspaceUrl } from './studio-navigation'
import WorkspaceSetup from './WorkspaceSetup'
import CandidatePanel, { isCandidateRunning } from './CandidatePanel'
import type { Candidate } from './CandidatePanel'
import StudioReleasePanel from './StudioReleasePanel'
import type { Prototype, WorkspaceReleaseState } from './studio-types'
import type { ManagedWorkspace } from './studio-navigation'

function DiscoveryDetail({level, change}: {level?: string; change?: (value:string) => void}) {
  return <label>Discovery detail
    <select name="discoveryLevel" value={level} onChange={event => change?.(event.target.value)}>
      <option value="owner">Product owner</option><option value="technical">Technical product owner</option>
      <option value="developer">Developer</option><option value="expert">Expert</option>
    </select>
  </label>
}

type DiscoveryResult = {
  suggestions?: {options:string[]; why:string}[]
  blockers?: string[]
  requirements: string[]; assumptions: string[]; questions: string[]; acceptance: string[]
}
export type Idea = {
  acceptance?: Acceptance
  mission?: Mission
  draftOwner?: string
  discoveryLevel?: string
  refinement?: {operation:'prototype'|'update'|'restart'}
  refinementError?: string
  workType?: 'bug-fix'
  bugFixToken?: string
  bugFixPreview?: boolean
  workflowChoices?: string[]
  priority?:string;parentId?:string;parentRevision?:number;afterId?:string
  schedule?:{waiting?:boolean;weekly?:boolean;checkedAt?:number;error?:string}
  localDeployment?: { status: 'installing' | 'restarting' | 'checking' | 'implemented' | 'rolling-back' | 'rolled-back' | 'failed'; version: string; error?: string }
  files?: string[]
  inputImpact?: {reassess:string[], unchanged:string[]}
  pendingFiles?: {name:string, version:number, submission:string, sha256:string}[]
  planned?: boolean
  latest?: Candidate
  id: string; productId: string; title: string; description: string; createdAt: string
  lifecycle?: 'stopped' | 'rework'; reason?: string; additionalInstructions?: string; history?: Pick<Idea, "reason" | "answers" | "additionalInstructions" | "discovery">[]
  discovery?: { status: 'running' | 'passed' | 'failed' | 'cancelled'; runId: string; result?: DiscoveryResult; error?: string }
  answers?: string[]; featureId?: string; prototype?: Prototype; candidateFingerprint?: string
}
export type Workspace = {ideaQueue?:string[]; bugFixEnabled?:boolean} & ManagedWorkspace & WorkspaceReleaseState
type Studio = { submittedId?:string; localUpgrade?: boolean; deployApproval?: { status: string }; releaseHandoff?: Handoff; candidateError?: string; verifier?: Verifier; verifierProfiles?: Record<string, Verifier>; repositories: string[]; products: Workspace[]; ideas: Idea[]; selectedProductId?: string; docker: boolean; candidateBuild?: boolean; candidate?: Candidate; githubSetup?: boolean; githubAuthenticated?: boolean; codexAuthenticated?: boolean; signIns?: { github?: { status: string; code?: string }; codex?: { status: string; code?: string } } }
type Action = Record<string, unknown>
type View = 'Overview' | 'Features' | 'Work' | 'Releases & environments' | 'Settings'
const views: View[] = ['Overview', 'Features', 'Work', 'Releases & environments', 'Settings']

const endpoint = '/api/v1/studio'
const stages = ['Idea', 'Discover', 'Prototype', 'Build', 'Verify', 'Review', 'Deploy', 'Operate', 'Maintain', 'Evolve'] as const
export type Mutation = (action: Action, signal?: AbortSignal) => Promise<Studio | undefined>
type Stage = typeof stages[number]

function ideaStatus(idea: Idea) {
  if (idea.refinement) return idea.refinement.operation === 'prototype' ? 'Refining prototype' :
    idea.refinement.operation === 'update' ? 'Updating discovery' : 'Restarting discovery'
  if (idea.mission) return idea.mission.label
  if (idea.localDeployment?.status === 'implemented') return 'Implemented'
  if (idea.prototype?.invalid) return 'Preview changed'
  if (idea.lifecycle === 'stopped') return 'Stopped'
  if (idea.prototype?.decision?.mode === 'bug-fix') return 'Bug fix'
  if (idea.lifecycle === 'rework') return 'Rework'
  if (idea.prototype?.decision?.status === 'approved') return 'Prototype approved'
  if (idea.prototype?.decision?.status === 'changes-requested') return 'Prototype changes requested'
  if (idea.prototype) return 'Prototype review'
  if (idea.discovery?.status === 'running') return 'Discovering'
  if (idea.discovery?.status === 'failed') return 'Discovery failed'
  if (idea.discovery?.status === 'passed') return idea.discovery.result?.questions.length === (idea.answers?.length ?? 0) ? 'Discovery complete' : 'Needs answers'
  return idea.workType === 'bug-fix' ? 'Bug fix' : 'Ready for discovery'
}

function StagePanel({ ideas,open,error,idea, product, busy, mutate, candidateBuild, verifier, openSettings }: {
  ideas:Idea[];open:(id:string)=>void;error:string;idea: Idea; product: Workspace; busy: boolean; candidateBuild: boolean; verifier?: Verifier; openSettings: () => void; mutate: Mutation
}) {
  const prototype = idea.prototype
  const setupNeeded = verifier?.status === 'unconfigured' && !candidateBuild
  const projectScope = Boolean(idea.candidateFingerprint)
  const [launch, setLaunch] = useState<Candidate>()
  const [candidateProgress, setCandidateProgress] = useState<{ digest?: string; candidate?: Candidate }>()
  const currentCandidate = candidateProgress?.digest === prototype?.digest ? candidateProgress?.candidate : undefined
  const [launchError, setLaunchError] = useState('')
  const [revisionDraft, setRevisionDraft] = useState<{ digest: string; text: string }>()
  const discovery = idea.discovery
  const result = discovery?.result
  const stopped = idea.lifecycle === 'stopped'
  const fixing = prototype?.decision?.mode === 'bug-fix'
  const buildApproved = !prototype?.invalid && !stopped && prototype?.decision?.status === 'approved'
  const [level,setLevel] = useState(idea.discoveryLevel ?? 'owner')
  useEffect(() => setLevel(idea.discoveryLevel ?? 'owner'), [idea.id,idea.discoveryLevel])
  const active = discovery?.status === 'running' || !!idea.refinement
  const [selection, setSelection] = useState<Stage>()
  const [viewedDesign, setViewedDesign] = useState<string>()
  const lastPrototype = useRef(prototype?.digest)
  useEffect(() => {
    if (prototype?.digest && lastPrototype.current !== prototype.digest && selection === 'Discover') setSelection('Prototype')
    lastPrototype.current = prototype?.digest
  }, [prototype?.digest, selection])
  const release = product.releases?.filter(item => item.ideaIds?.includes(idea.id)).at(-1)
  const test = release && product.test?.releaseId === release.id ? product.test : undefined
  const deployed = release && product.environment?.current?.releaseId === release.id
  const candidateRunning = isCandidateRunning(currentCandidate)
  const developing = candidateRunning && currentCandidate?.phase !== 'verifying'
  const deployedBefore = Boolean(deployed || release && product.environment?.history.some(event =>
    event.releaseId === release.id && event.outcome === 'healthy'))
  const verifyEnabled = !developing && Boolean(release || currentCandidate?.phase === 'verifying' || ['passed', 'integrated'].includes(currentCandidate?.status ?? ''))
  const readyForReview = ['passed', 'integrated'].includes((currentCandidate ?? idea.latest)?.status ?? '')
  const reviewEnabled = !candidateRunning && Boolean(release?.verification || readyForReview)
  const releaseMatchesCandidate = Boolean(currentCandidate?.commit && release?.revision === currentCandidate.commit &&
    release.verification && release.verification.testId === test?.id && test.status === 'running')
  const expectedDeployment = product.environment?.current?.id ?? null
  const publishedPr = (currentCandidate ?? idea.latest)?.pr?.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/)?.[0]
  const candidateStageReached = Boolean(currentCandidate && currentCandidate.status !== 'idle' || idea.latest)
  const deployEnabled = Boolean(publishedPr || deployedBefore || (!candidateStageReached || releaseMatchesCandidate) && release?.approval?.status === 'approved' ||
    release && product.environment?.operation?.releaseId === release.id)
  const localDeployment = idea.localDeployment
  const operatingLocally = localDeployment?.status === 'checking' || localDeployment?.status === 'implemented'
  const [handoff, setHandoff] = useState<{ plan: Handoff; digest?: string }>()
  const publication = !stopped && !localDeployment && handoff?.digest === prototype?.digest
    ? completedHandoff(handoff?.plan, publishedPr) : undefined
  const operating = operatingLocally || Boolean(publication)
  const canFollowUp = !stopped && Boolean(deployed || localDeployment?.status === 'implemented' || publication)
  const wasOperating = useRef(false)
  useEffect(() => {
    if (operating !== wasOperating.current) setSelection(operating ? 'Operate' : 'Deploy')
    wasOperating.current = operating
  }, [operating])
  const unlocked: Partial<Record<Stage, boolean>> = {
    Verify: verifyEnabled, Review: reviewEnabled, Deploy: deployEnabled, Operate: deployedBefore || operating,
    Maintain: canFollowUp, Evolve: canFollowUp,
  }
  const requestedStage = selection ?? (idea.workType === 'bug-fix' && idea.bugFixToken ? 'Idea' : operating ? 'Operate' : deployed || publishedPr ? 'Deploy' : readyForReview ? 'Review' : release ? 'Verify' : buildApproved ? 'Build' : prototype ? 'Prototype' : discovery ? 'Discover' : 'Idea')
  const stage = unlocked[requestedStage] === false ? developing || !verifyEnabled ? 'Build' : 'Verify' : requestedStage
  const [change, setChange] = useState<'stop'|'rework'|'update'|'restart'|'prototype'>()
  const [reason, setReason] = useState('')

  const runId = discovery?.runId ?? ''
  const discoveryReady = discovery?.status === 'passed' && result?.questions.length === (idea.answers?.length ?? 0)
  const discoveryAction = result ? 'Update discovery' : discovery?.status === 'failed' ? 'Retry discovery' : 'Start discovery'
  const prototypeUrl = (digest: string) => workspaceUrl(idea.productId) + '&' + new URLSearchParams({ prototype: idea.id, revision: digest })

  async function generatePrototype(steps?: string[]) {
    const saved = await mutate({ action: 'generate-prototype', ideaId: idea.id, steps })
    const revision = saved?.ideas.find(item => item.id === idea.id)?.prototype
    if (revision) setSelection('Prototype')
  }


  const [workflowAccess, setWorkflowAccess] = useState<{ token?: string; paths: string[] }>()
  const workflows = workflowAccess?.token === idea.bugFixToken ? workflowAccess?.paths ?? [] : []
  const fixButton = idea.workType === 'bug-fix' && idea.bugFixToken && !buildApproved && <div>
    <p>Fix bug starts diagnosis, a targeted build and verification. Deployment still needs your approval.</p>
    {!!idea.workflowChoices?.length && <fieldset className="workflow-access">
      <legend>GitHub workflow access</legend>
      <p>Select only the workflows this fix may change. Review the diff before approving deployment. GitHub can run workflows as soon as the branch is pushed.</p>
      {idea.workflowChoices.map(path => <label key={path}>
        <input type="checkbox" checked={workflows.includes(path)} disabled={busy} onChange={event =>
          setWorkflowAccess({token:idea.bugFixToken, paths:event.target.checked ? [...workflows,path] : workflows.filter(item => item !== path)})}/>
        <code>{path}</code>
      </label>)}
      <p>Other GitHub settings stay protected.</p>
    </fieldset>}
    <button className="button primary" disabled={busy || Boolean(idea.workflowChoices?.length && !workflows.length)} onClick={async () => {
      const result = await mutate({ action: 'fix-bug', ideaId: idea.id, bugFixToken: idea.bugFixToken, workflows })
      if (result) {
        setLaunch(result.candidate)
        setLaunchError(result.candidateError ?? '')
        setSelection('Build')
      }
    }}><Wrench size={15}/> Fix bug</button>
  </div>

  function beginRework(){setChange('rework')}
  async function rework(note:string,files:File[],description:string){
    if (change === 'prototype' || change === 'update' || change === 'restart') {
      const action = {prototype:'refine-prototype', update:'update-discovery', restart:'restart-discovery'}[change]
      const saved = await mutate({action,level,ideaId:idea.id,runId,digest:prototype?.digest,reason:note})
      if (saved) {
        setChange(undefined)
        setSelection(change === 'prototype' ? 'Prototype' : 'Discover')
      }
      return
    }
    const saved=await mutate({action:'rework',ideaId:idea.id,reason:note,description,digest:prototype?.digest,files:await uploads(files)})
    if(!saved)return
    setChange(undefined);setLaunch(undefined);setLaunchError('');setCandidateProgress(undefined)
    setSelection('Idea')

  }
  return <section className="panel studio-delivery" aria-label="Idea delivery lifecycle">
    <div className="panel-heading studio-delivery-heading"><div>
      <h2>{idea.title}</h2><p>{ideaStatus(idea)}</p>
    </div><div className="actions">
      <button className="button" disabled={busy || !!idea.refinement} onClick={beginRework}><RotateCcw size={15} /> Rework idea</button>
      {!stopped && <button className="button studio-stop" disabled={busy} onClick={() => { setChange('stop'); setReason('') }}><Square size={14} /> Stop idea</button>}
    </div></div>
    <div className="stages studio-stages" aria-label="Delivery stages">
      {stages.filter(item => !fixing || (item !== 'Discover' && item !== 'Prototype')).map(item => {
        const complete = item === 'Idea' || item === 'Discover' && discovery?.status === 'passed' || item === 'Prototype' && prototype?.decision?.status === 'approved'
          || item === 'Build' && Boolean(release || currentCandidate?.phase === 'verifying' || ['passed', 'integrated'].includes(currentCandidate?.status ?? ''))
          || item === 'Verify' && Boolean(release?.verification || ['passed', 'integrated'].includes(currentCandidate?.status ?? ''))
          || item === 'Review' && (publishedPr || release?.approval?.status === 'approved') || item==='Operate' && (deployed||localDeployment?.status==='implemented') || item === 'Deploy' && (deployed || operating)
        const running = item === 'Prototype' && idea.refinement?.operation === 'prototype' || item === 'Discover' && active && idea.refinement?.operation !== 'prototype' || item === 'Build' && developing ||
          item === 'Verify' && candidateRunning && currentCandidate?.phase === 'verifying'
        const Icon = icons[item]
        return <button key={item} className={'stage' + (stage === item ? ' current' : '')+(complete?' done':'')} aria-pressed={stage === item}
          disabled={unlocked[item] === false}
          onClick={() => setSelection(item)}><span><Icon size={19}/>{running?<Clock3 className="badge" size={14}/>:complete?<Check className="badge" size={14}/>:null}</span>{item}</button>
      })}
    </div>
    <div className="studio-stage-body">
      {change==='stop'&&<form className="studio-form studio-decision" onSubmit={async event=>{
        event.preventDefault()
        if(await mutate({action:'stop',ideaId:idea.id,reason})){setChange(undefined);setSelection(undefined)}
      }}><h3>Stop this idea</h3><p>Stop active work and keep its history.</p>
      <label>Reason<textarea required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <div className="actions"><button type="button" className="button" onClick={()=>setChange(undefined)}>Cancel</button>
      <button disabled={busy||!reason.trim()} className="button primary">Confirm stop</button></div></form>}
      {idea.refinement && <p role="status">{ideaStatus(idea)}… Your current work stays available until the revision is ready.</p>}
      {idea.refinementError && <p role="alert">{idea.refinementError}</p>}
      {change && change !== 'stop' && <ChangeRequest
        title={{update:'Update discovery',restart:'Restart discovery',prototype:'Refine prototype',rework:'Rework idea'}[change]}
        context={{update:'Keep earlier decisions and revisit only changed requirements.',restart:'Reassess the entire brief. Prior answers stay in history.',prototype:'Keep existing requirements and answers. Revise only the prototype. Use Rework idea to change source files.',rework:''}[change]}
        revision={prototype?.revision} existing={idea.files} brief={change === 'rework' ? idea.description : undefined}
        allowFiles={change === 'rework'} busy={busy} error={error}
        action={{update:'Update discovery',restart:'Restart discovery',prototype:'Refine prototype',rework:'Save rework'}[change]}
        close={()=>setChange(undefined)} submit={rework}/>}
      {idea.parentId&&<button className="wp-link" onClick={()=>open(idea.parentId!)}>Parent · {ideas.find(i=>i.id===idea.parentId)?.title} · Revision {idea.parentRevision}</button>}
      {idea.afterId&&<button className="wp-link" onClick={()=>open(idea.afterId!)}>{idea.schedule?.waiting?'Scheduled after':'Prerequisite'} · {ideas.find(i=>i.id===idea.afterId)?.title}</button>}
      {idea.pendingFiles && <section><h3>Pending documents</h3>
        {idea.inputImpact && <p>Reassess after approval · {idea.inputImpact.reassess.join(', ') || 'No task inputs changed'}</p>}
        {idea.pendingFiles.map(f => <p key={f.name}>{f.name} v{f.version} · {f.sha256}</p>)}
        <button className="button" disabled={busy} onClick={() => mutate({action:'approve-files',ideaId:idea.id,submission:idea.pendingFiles?.[0].submission})}>Approve files</button>
      </section>}
      {idea.reason && <p className="studio-note"><strong>{stopped ? 'Stopped' : 'Rework notes'}</strong> · {idea.reason}</p>}
      {stage === 'Idea' && <div className="studio-stage-section">
        <h3>Idea brief</h3><p>{idea.description}</p>
        {idea.files && <ul aria-label="Idea files">{idea.files.map((name, i) => <li key={i}>{name}</li>)}</ul>}
        {fixButton}
        {!stopped && !discovery && !fixing && <DiscoveryDetail level={level} change={setLevel}/>}
        {!stopped && !idea.pendingFiles && !discovery && !fixing && <button className={fixButton ? 'button' : 'button primary'} disabled={busy} onClick={() => {
          setSelection('Discover')
          void mutate({ action: 'discover', ideaId: idea.id, level })
        }}>Start discovery <ArrowRight size={15} /></button>}
      </div>}
      {(stage === 'Discover' || stage === 'Prototype') && !!result?.blockers?.length && <details className="studio-note">
        <summary>Technical blockers · {result.blockers.length}</summary>
        <ul>{result.blockers.map((item,index)=><li key={index}>{item}</li>)}</ul>
      </details>}
      {stage === 'Discover' && <div className="studio-stage-section">
        <h3>Discovery</h3>
        <p role="status">{ideaStatus(idea)}{discovery && <> · Run <code>{discovery.runId}</code></>}</p>
        {discovery?.error && <p className="error">{discovery.error}</p>}
        {active && !idea.refinement && <p>Forgegentic is examining the repository and drafting requirements.</p>}
        {!stopped && !active && !buildApproved && !idea.pendingFiles && <>
          <DiscoveryDetail level={level} change={setLevel}/>
          <div className="actions">
            <button className="button primary" disabled={busy} onClick={() => result ? setChange('update') : void mutate({ action: 'discover', ideaId: idea.id, level })}>{discoveryAction}</button>
            {result && <button className="button" disabled={busy} onClick={()=>setChange('restart')}>Restart discovery</button>}
          </div>
        </>}
        {result && <>
          <div className="studio-evidence">
            {([['Requirements', result.requirements], ['Assumptions', result.assumptions], ['Acceptance criteria', result.acceptance]] as const).map(([label, values]) =>
              <div key={label}><h4>{label}</h4>{values.length ? <ul>{values.map((value, index) => <li key={index}>{value}</li>)}</ul> : <p>None recorded.</p>}</div>)}
          </div>
          {result.questions.length === 0 && <p>No open questions. You can review the prototype.</p>}
          {result.questions.length > 0 && <DiscoveryForm key={runId} idea={idea} questions={result.questions}
            disabled={busy || stopped || active} submit={async (answers, additionalInstructions) => {
              if (!await mutate({ action: 'answer', ideaId: idea.id, runId, answers, additionalInstructions })) return false
              setSelection('Prototype')
              return true
            }}/>}

        </>}
      </div>}
      {stage === 'Prototype' && <div className="studio-stage-section">
        <h3>Prototype</h3>
        {!prototype && <p>{discoveryReady ? 'Preparing the prototype…' : 'The prototype is generated after discovery and any required answers.'}</p>}
        {!stopped && prototype?.decision?.status === 'changes-requested' && <form className="studio-form studio-decision" onSubmit={event => {
          event.preventDefault()
          const text = revisionDraft?.digest === prototype.digest ? revisionDraft.text : prototype.steps.join('\n')
          void generatePrototype(text.split('\n').map(step => step.trim()).filter(Boolean))
        }}>
          <label>Revised walkthrough steps (one per line)<textarea rows={5} required
            value={revisionDraft?.digest === prototype.digest ? revisionDraft.text : prototype.steps.join('\n')}
            onChange={event => setRevisionDraft({ digest: prototype.digest, text: event.target.value })} /></label>
          <button className="button primary" disabled={busy}>Generate new revision</button>
        </form>}
        {prototype?.invalid && !stopped && <button className="button" disabled={busy} onClick={() => void generatePrototype()}>Regenerate preview</button>}
        {prototype && <>
          {prototype.invalid && <p role="alert">Preview content changed. Regenerate and repeat the walkthrough before review.</p>}
          <p>Revision {prototype.revision} · {prototype.decision?.status ?? 'Awaiting review'}</p>
          {!prototype.invalid&&<PrototypeReview ideaId={idea.id} onReady={setViewedDesign} key={prototype.digest} draft={prototype} url={prototypeUrl(prototype.digest)}/>}
          {prototype.test && <p>Walkthrough completed at {prototype.test.at}.{prototype.test.note && ` Note: ${prototype.test.note}`}</p>}
          {prototype.decision?.feedback && <p className="studio-note">{prototype.decision.feedback}</p>}
          {fixButton}
          {!prototype.invalid && !prototype.decision && !stopped && <div className="actions">
            <button className="button" disabled={busy || active} onClick={() => setChange('prototype')}>Refine prototype</button>
            <button className="button" disabled={busy || active} onClick={() => setChange('update')}>Update discovery</button>
            <button className="button" disabled={busy || active} onClick={() => setChange('restart')}>Restart discovery</button>
            <button className="button primary" disabled={busy||active||!!idea.pendingFiles||Boolean(prototype.design && viewedDesign !== prototype.digest)} onClick={async () => {
              const result = await mutate({ action: 'decide-prototype', ideaId: idea.id, digest: prototype.digest, decision: 'approve' })
              if (result) {
                setLaunch(result.candidate)
                setLaunchError(result.candidateError ?? '')
                setSelection('Build')
              }
            }}>{projectScope ? 'Approve & build' : 'Approve prototype'}</button>
          </div>}
        </>}
      </div>}
      {stage==='Review' && buildApproved && idea.acceptance && <AcceptanceReview key={idea.acceptance.id ?? idea.id}
        result={idea.acceptance} busy={busy} ideaId={idea.id} mutate={mutate}/>}
      <div hidden={!['Build', 'Verify', 'Review'].includes(stage)}>
        {fixing && stage === 'Build' && <p className="studio-note">Bug fix · Reproduce the failure, add a regression test and make the smallest correction.</p>}
        {fixing && stage === 'Review' && <p className="studio-note">Bug fix · Review the correction and regression test before approving deployment.</p>}
        {launchError && <p role="alert" className="error">{launchError}</p>}
        <CandidatePanel revision={prototype?.revision} existing={idea.files} error={error}
          onFiles={(note,files)=>rework(note,files,idea.description)} onIdeaRework={() => { beginRework(); setSelection('Idea') }} initialCandidate={launch} key={idea.candidateFingerprint ?? prototype?.digest} ideaId={idea.id} approved={buildApproved}
          prototypeFingerprint={idea.candidateFingerprint} busy={busy} mutate={mutate} configured={candidateBuild} setupNeeded={setupNeeded} openSettings={openSettings}
          showVerification={stage === 'Verify'} showReview={stage === 'Review'} verifierChecks={verifier?.checks}
          deployment={releaseMatchesCandidate && release && release.approval?.status !== 'changes-requested' ? {
            approved: release.approval?.status === 'approved' && release.approval?.testId === test?.id &&
              (release.approval?.expected ?? null) === expectedDeployment,
            approve: async () => Boolean(await mutate({ action: 'decide-release', productId: product.id, ideaId: idea.id,
              releaseId: release.id, decision: 'approve', expected: expectedDeployment, candidateCommit: currentCandidate?.commit })),
            open: () => setSelection('Deploy'),
          } : undefined}
          onRework={() => setSelection('Build')} onPublished={() => setSelection('Deploy')}
          onStatus={candidate => {
            setCandidateProgress({ digest: prototype?.digest, candidate })
            if (!candidate?.pr && ['passed', 'integrated'].includes(candidate?.status ?? '') && (stage === 'Build' || stage === 'Verify')) setSelection('Review')
          }}
          onVerifying={() => { if (stage === 'Build') setSelection('Verify') }} />
      </div>
      {(stage === 'Deploy' || release && ['Build', 'Verify', 'Review'].includes(stage)) && <div className="studio-stage-section"><h3>{stage}</h3>
        {stage === 'Deploy' && localDeployment && <p role="status">
          {localDeployment.error ?? ({ installing: 'Installing Studio', restarting: 'Restarting Studio', 'rolling-back': 'Restoring the previous Studio' } as Record<string, string>)[localDeployment.status]} · v{localDeployment.version}
        </p>}
        {stage === 'Deploy' && publishedPr && <>
          <p>Pull request opened on GitHub.</p>
          <a className="wp-link" href={publishedPr} target="_blank" rel="noreferrer">Open pull request <ArrowRight size={15} /></a>
          <ReleaseHandoff key={publishedPr} ideaId={idea.id} pr={publishedPr} busy={busy} request={mutate}
            onPlan={plan => setHandoff({ plan, digest: prototype?.digest })} />
        </>}
        {release ? <>
          <p>Linked release {release.version} · <code>{release.revision}</code></p>
          {stage === 'Verify' && release.verification && <p>HTTP health verification recorded at {release.verification.at}.</p>}
          {stage === 'Review' && <p>Deployment review · {release.approval?.status ?? 'Awaiting review'}</p>}
          {stage === 'Deploy' && <p>{deployed ? 'Running in Local candidate.' : 'This release is not running.'}</p>}
          {stage === 'Verify' && test?.url && <a className="wp-link" href={test.url} target="_blank" rel="noopener noreferrer">Open test build <ArrowRight size={15} /></a>}
        </> : !localDeployment && !publishedPr && <p>No release artifact is linked to this work item.</p>}
        <a className="wp-link" href={workspaceUrl(idea.productId) + '&view=Releases'}>Open test environments and releases <ArrowRight size={15} /></a>
      </div>}
      {stage === 'Operate' && <div className="studio-stage-section">
        <h3>Operate</h3>{operatingLocally ? <p role="status">Studio v{localDeployment.version} · {localDeployment.status === 'implemented' ? 'Smoke test passed. Idea implemented.' : 'Running the workspace smoke test.'}</p> : deployed ? <p>This release is running in Local candidate.</p> : publication ? <>
          <p role="status">{publication.status === 'recorded' ? 'External release evidence recorded' : publication.status === 'workflow-succeeded' ? 'Release workflow succeeded' : 'Release verified'} · <code>{publication.artifactRevision ?? publication.revision}</code></p>
          <p>No running environment recorded.</p>
          <a className="wp-link" href={publication.evidence ?? publication.runUrl} target="_blank" rel="noreferrer">Open release evidence <ArrowRight size={15} /></a>
        </> : <p>This release was previously deployed.</p>}
        <a className="wp-link" href={workspaceUrl(idea.productId) + '&view=Releases'}>Open environments <ArrowRight size={15} /></a>
      </div>}
        {(stage==='Operate'||stage==='Deploy')&&unlocked.Evolve&&<div className="actions"><button className="button primary" onClick={()=>setSelection('Evolve')}><Sprout size={16}/>Go to Evolve</button>
        <button className="button" onClick={()=>setSelection('Maintain')}><Wrench size={16}/>Maintain</button></div>}
      {stage==='Evolve'&&<Evolve {...{idea,ideas,product,open,busy,mutate}}/>}
      {stage==='Maintain'&&<section className="studio-stage-section"><h3>Source integrity</h3>
        {idea.files?.length?<><p>Check {idea.files.length} source files against their approved digests. Weekly checks run while local Studio is open.</p>
        {idea.schedule?.checkedAt&&<p role="status">{new Date(idea.schedule.checkedAt).toLocaleString()} · {idea.schedule.error??'Source check passed'}</p>}
        <div className="actions">{[!!idea.schedule?.weekly,!idea.schedule?.weekly].map((weekly,i)=><button key={i} className="button" disabled={busy} onClick={()=>void mutate({action:'source-check',productId:product.id,ideaId:idea.id,weekly})}>{i===0?'Check now':weekly?'Enable weekly checks':'Disable weekly checks'}</button>)}</div></>:<p>No source files attached. Use Rework idea to add documents.</p>}
        <button className="wp-link" onClick={()=>setSelection('Evolve')}>Go to Evolve <ArrowRight size={16}/></button></section>}
      {!!idea.history?.length && <details className="studio-history"><summary>Idea history ({idea.history.length})</summary>
        <ul>{idea.history.map((entry, index) => <li key={index}>{entry.reason ?? 'Previous discovery run retained'}
          <div className="submitted-text">{entry.discovery?.runId}
            {entry.answers?.map((answer,i) => <p key={i}><strong>{entry.discovery?.result?.questions[i]}</strong>{'\n'}{answer}</p>)}
            {entry.additionalInstructions && <p>Additional instructions{'\n'}{entry.additionalInstructions}</p>}
          </div></li>)}</ul>
      </details>}
    </div>
  </section>
}

export default function ProductStudio({ workspace, globalSettings }: { workspace: string | null; globalSettings: boolean }) {
  const navigation = useContext(StudioNavigation)
  const updateNavigation = navigation?.update
  const [studio, setStudio] = useState<Studio>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const params = new URLSearchParams(location.search)
  const initialView = params.get('view')
  const [view, setView] = useState<View>(initialView === 'Releases' ? 'Releases & environments' : initialView === 'Work' ? 'Work' : 'Overview')
  const [ideaId, setIdeaId] = useState(params.get('idea') ?? undefined)
  useEffect(() => {
    if (view !== 'Work' || !workspace || globalSettings) return
    const url = new URL(location.href)
    url.searchParams.set('view', 'Work')
    if (ideaId) url.searchParams.set('idea', ideaId)
    else url.searchParams.delete('idea')
    history.replaceState(history.state, '', url)
  }, [view, workspace, ideaId, globalSettings])
  const [featureId, setFeatureId] = useState<string>()
  const [newFeature, setNewFeature] = useState(false)
  const [retire, setRetire] = useState(false)
  const [target, setTarget] = useState<string>()
  const [confirmation, setConfirmation] = useState('')
  const [archive, setArchive] = useState(false)
  const [backlog,setBacklog]=useState(false)
  const [bugWorkspace, setBugWorkspace] = useState<string>()
  const [showTypes, setShowTypes] = useState(false)
  function openForm(bug: boolean) {
    setShowTypes(false)
    setBugWorkspace(bug ? product?.id : undefined)
    setView('Work')
    setIdeaId(undefined)
    setNewIdea(true)
  }
  const [newIdea, setNewIdea] = useState(false)
  const [name, setName] = useState('')
  const [repository, setRepository] = useState('')
  const [localSetup, setLocalSetup] = useState(false)
  const [setupRefresh, setSetupRefresh] = useState(0)
  const [files, setFiles] = useState<File[]>([])
  const [reading, setReading] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const products = studio?.products.filter(item => !item.archivedAt) ?? []
  const product = workspace === 'new' ? undefined : !workspace || workspace === 'products'
    ? products[0] : products.find(item => item.id === workspace)
  const bugForm = Boolean(bugWorkspace && bugWorkspace === product?.id && product.bugFixEnabled)
  const verifierProfile = product ? studio?.verifierProfiles?.[product.id] : undefined
  const linked = useMissions(product)
  const ideas = (studio?.ideas ?? []).filter(item => item.productId === product?.id).reverse()
    .map(item=>({...item,mission:linked?.rows.find(row=>row.idea===item.id)}))
  const reviews = ideas.filter(item=>item.mission?.approval)

  const idea = ideas.find(item => item.id === ideaId)
  const [search, setSearch] = useState('')
  const [stageFilter, setStageFilter] = useState('')
  const features = product?.features ?? []
  const feature = features.find(item => item.id === featureId)
  const current = product?.releases?.find(item => item.id === product.environment?.current?.releaseId)
  const deployedFeatures = new Set(current?.featureIds ?? [])
  const awaiting = ideas.filter(item => item.prototype && !item.prototype.decision && item.lifecycle !== 'stopped')
  const deploymentPending = product?.test ? product.releases?.find(item => item.id === product.test?.releaseId
    && item.verification?.testId === product.test?.id
    && item.approval?.status !== 'changes-requested'
    && !(item.approval?.status === 'approved' && item.approval.testId === product.test?.id
      && item.approval.expected === (product.environment?.current?.id ?? null))) : undefined

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    let watchLocalDeployment = false
    async function load() {
      let shouldPoll = false
      try {
        const response = await fetch(endpoint, { signal: controller.signal })
        if (!response.ok) {
          const payload = await response.json().catch(() => null)
          throw new Error(payload?.error || 'Workspace service is unavailable.')
        }
        const data: Studio = await response.json()
        setStudio(data)
        setError('')
        watchLocalDeployment = Boolean(data.localUpgrade && view === 'Work' && ideaId)
        updateNavigation?.(data.products)
        shouldPoll = data.ideas.some(item => item.refinement || item.acceptance?.busy || isCandidateRunning(item.latest) || item.discovery?.status === 'running') ||
          Object.values(data.signIns ?? {}).some(session => session.status === 'pending')
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Workspace service is unavailable.')
      }
      if ((shouldPoll || watchLocalDeployment) && !controller.signal.aborted) {
        timer = setTimeout(load, shouldPoll ? 1500 : 30000)
      }
    }
    void load()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [updateNavigation, busy, setupRefresh, view, ideaId])

  async function mutate(action: Action, signal?: AbortSignal) {
    if (!signal) { setBusy(true); setError('') }
    try {
      const response = await fetch(endpoint, { method: 'POST', headers: { ...(action.action === 'answer' ? { 'X-Discovery-Answers': '1' } : {}), ...(action.files ? { 'X-Idea-Files': '1' } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(action), signal })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Workspace action failed.')
      if (!signal && Array.isArray(data.products)) { setStudio(data); updateNavigation?.(data.products) }
      return data as Studio
    } catch (error) {
      if (!signal) setError(error instanceof Error ? error.message : 'Workspace action failed.')
    } finally {
      if (!signal) setBusy(false)
    }
  }

  const repo = repository || studio?.repositories?.[0] || ''
  if (globalSettings) {
    const archived = studio?.products.filter(item => item.archivedAt) ?? []
    return <main className="studio-page">
      <div className="page-heading"><div><h1>Forgegentic settings</h1><p>Manage archived workspaces.</p></div></div>
      {error && <p className="error" role="alert">{error}</p>}
      <section className="wp-panel">
        <div className="wp-panel-head"><h2>Archived workspaces ({archived.length})</h2></div>
        {archived.length ? archived.map(item => <div className="wp-settings-row" key={item.id}>
          <div><h3>{item.name}</h3><p>{item.repository}</p></div><div className="actions">
            <button className="button" disabled={busy} onClick={() => void mutate({ action: 'restore-workspace', productId: item.id })}>Restore workspace</button>
            <button className="button studio-stop" onClick={() => { setTarget(item.id); setConfirmation('') }}>Delete workspace</button>
          </div>
          {target === item.id && <form className="studio-form studio-decision" onSubmit={async event => {
            event.preventDefault()
            if (await mutate({ action: 'delete-workspace', productId: item.id, confirmation })) setTarget(undefined)
          }}>
            <p>This removes workspace records from Forgegentic. The Git repository and run artifacts are kept.</p>
            <label>Type {item.name} to confirm<input required value={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>
            <div className="actions"><button type="button" className="button" onClick={() => setTarget(undefined)}>Cancel</button>
              <button className="button studio-stop" disabled={busy || confirmation !== item.name}>Confirm delete</button></div>
          </form>}
        </div>) : <p className="wp-empty">{studio ? 'No archived workspaces.' : 'Loading workspaces…'}</p>}
      </section>
    </main>
  }
  return <main className="studio-page">
    <div className="page-heading"><div>
      <h1>{product?.name ?? (studio?.products ? 'Add workspace' : 'Workspaces')}</h1>
      <p>{product ? <><GitBranch size={14} /> <code>{product.repository}</code></> : studio?.githubSetup && !localSetup ? 'Choose the GitHub repository Studio will use for ideas and releases.' : 'Choose a local Git repository for this workspace.'}</p>
    </div>{product && <div className="studio-create-split" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setShowTypes(false)
    }} onKeyDown={event => {
      if (event.key === 'Escape') { setShowTypes(false); event.currentTarget.querySelector<HTMLButtonElement>('[aria-expanded]')?.focus() }
    }}>
      <button className="button primary" onClick={() => openForm(false)}><Plus size={16} /> New idea</button>
      {product.bugFixEnabled && <>
        <button className="button primary" aria-label="More work types" aria-expanded={showTypes} onClick={() => setShowTypes(!showTypes)}><ChevronDown size={16}/></button>
        {showTypes && <button className="button" onClick={() => openForm(true)}><Wrench size={16}/> Fix bug</button>}
      </>}
    </div>}</div>
    {error && <p className="error" role="alert">{error}</p>}
    {!studio && !error && <p role="status">Loading workspace…</p>}
    {studio?.githubSetup && !product && <div className="actions setup-switch">
      <button type="button" className="button" onClick={() => setLocalSetup(!localSetup)}>{localSetup ? 'Set up through GitHub' : 'Use an existing local checkout'}</button>
    </div>}
    {studio?.githubSetup && !product && !localSetup && <WorkspaceSetup
      github={Boolean(studio.githubAuthenticated)} codex={Boolean(studio.codexAuthenticated)} busy={busy} signIns={studio.signIns}
      refresh={() => setSetupRefresh(value => value + 1)} submit={mutate} />}
    {studio && !product && (!studio.githubSetup || localSetup) && <section className="panel" aria-label="Add workspace">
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
      <nav className="wp-tabs" aria-label="Workspace views">
        {views.map(item => <button key={item} aria-current={view === item ? 'page' : undefined} onClick={() => { if (item === 'Work') setIdeaId(undefined); setView(item) }}>{item}</button>)}
      </nav>
      {linked?.failed && <p role="status">Local mission status unavailable. Check the CLI before acting.</p>}
      {view === 'Overview' && <>
        <div className="summary" aria-label="Workspace overview">
          <div><small>Features</small><strong>{features.length}</strong></div>
          <div><small>In progress</small><strong>{ideas.filter(item => item.mission ? item.mission.active : item.discovery?.status === 'running').length}</strong></div>
          <div><small>Approvals pending</small><strong>{awaiting.length + reviews.length + Number(Boolean(deploymentPending))}</strong></div>
          <div><small>Running release</small><strong>{current?.version ?? '—'}</strong></div>
        </div>
        <section className="wp-panel" aria-label="Approvals">
          <div className="wp-panel-head"><h2>Approvals</h2></div>
          {reviews.map(item => <button className="wp-row" key={'mission-'+item.id} onClick={() => {setIdeaId(item.id);setView('Work')}}>
            <span><strong>{item.mission?.label}</strong><small>{item.title} · {item.mission?.action}</small></span><ChevronRight size={16} /></button>)}
          {awaiting.map(item => <button className="wp-row" key={item.id} onClick={() => { setIdeaId(item.id); setView('Work') }}>
            <span><strong>Prototype review</strong><small>{item.title} · Revision {item.prototype?.revision}</small></span><ChevronRight size={16} /></button>)}
          {deploymentPending && <button className="wp-row" onClick={() => setView('Releases & environments')}>
            <span><strong>Deployment review</strong><small>{deploymentPending.version} → Local candidate</small></span><ChevronRight size={16} /></button>}
          {!awaiting.length && !reviews.length && !deploymentPending && <p className="wp-empty">No approvals pending.</p>}
        </section>
        <div className="wp-grid">
          <section className="wp-panel"><div className="wp-panel-head"><h2>In delivery</h2>
            <button className="wp-link" onClick={() => { setIdeaId(undefined); setView('Work') }}>All work <ArrowRight size={15} /></button></div>
            {ideas.filter(item => item.lifecycle !== 'stopped').map(item => <button className="wp-row" key={item.id}
              onClick={() => { setIdeaId(item.id); setView('Work') }}>
              <span><strong>{item.title}</strong><small>{ideaStatus(item)}</small></span><ChevronRight size={16} /></button>)}
            {!ideas.some(item => item.lifecycle !== 'stopped') && <p className="wp-empty">No active work.</p>}
          </section>
          <section className="wp-panel"><div className="wp-panel-head"><h2>Running now</h2></div>
            <div className="wp-content studio-stage-section"><p>{current ? `${current.version} · ${product.environment?.current?.healthy ? 'Healthy at last check' : 'Unhealthy at last check'}` : 'No release is running.'}</p>
              <button className="wp-link" onClick={() => setView('Releases & environments')}>View environments <ArrowRight size={15} /></button>
            </div>
          </section>
        </div>
      </>}
      {view === 'Features' && <div className="wp-grid">
        <section className="wp-panel"><div className="wp-panel-head"><h2>Features</h2>
          <button className="wp-button" onClick={() => setNewFeature(!newFeature)}>Add feature</button></div>
          {newFeature && <form className="studio-form studio-create" onSubmit={async event => {
            event.preventDefault()
            if (await mutate({ action: 'create-feature', productId: product.id, ...Object.fromEntries(new FormData(event.currentTarget)) })) setNewFeature(false)
          }}>
            <label>Feature name<input required name="name" maxLength={160} /></label>
            <label>Description<textarea required name="detail" maxLength={2000} rows={3} /></label>
            <label>Originating work item<select name="ideaId"><option value="">None</option>{ideas.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}</select></label>
            <button className="wp-button primary" disabled={busy}>Save feature</button>
          </form>}
          {features.map(item => <button className="wp-row" key={item.id} onClick={() => { setFeatureId(item.id); setRetire(false) }}>
            <span><strong>{item.name}</strong><small>{item.retiredAt ? 'Retired' : deployedFeatures.has(item.id) ? 'Deployed' : 'Tracked'}</small></span><ChevronRight size={16} /></button>)}
          {!features.length && !newFeature && <p className="wp-empty">Add a feature to track it separately from its ideas and releases.</p>}
        </section>
        {feature && <section className="wp-panel"><div className="wp-panel-head"><h2>{feature.name}</h2></div>
          <div className="wp-content studio-stage-section"><p>{feature.detail}</p>
            {feature.retiredAt && <p className="studio-note">Retired · {feature.retirementReason}</p>}
            {deployedFeatures.has(feature.id) && <p>{feature.retiredAt ? 'Still included in running' : 'Included in running'} release {current?.version}.</p>}
            {ideas.filter(item => item.featureId === feature.id).map(item => <button className="wp-link" key={item.id}
              onClick={() => { setIdeaId(item.id); setView('Work') }}>{item.title} <ArrowRight size={15} /></button>)}
            {!feature.retiredAt && !retire && <button className="wp-button danger" onClick={() => setRetire(true)}>Retire feature</button>}
            {retire && !feature.retiredAt && <form className="studio-form studio-decision" onSubmit={async event => {
              event.preventDefault()
              const reason = new FormData(event.currentTarget).get('reason')
              if (await mutate({ action: 'retire-feature', productId: product.id, featureId: feature.id, reason })) setRetire(false)
            }}>
              <p>Mark this feature as retired. Running releases remain unchanged.</p>
              <label>Retirement reason<textarea required name="reason" rows={2} maxLength={500} /></label>
              <div className="actions"><button type="button" className="button" onClick={() => setRetire(false)}>Cancel</button>
                <button className="wp-button danger" disabled={busy}>Confirm retirement</button></div>
            </form>}
          </div>
        </section>}
      </div>}
      {view === 'Releases & environments' && <StudioReleasePanel product={product} ideas={ideas} docker={Boolean(studio?.docker)} busy={busy} mutate={mutate} />}
      {view === 'Settings' && <><ExtensionProfile key={product.repository} repository={product.repository} />{verifierProfile && <VerifierSettings key={product.id}
        productId={product.id} approved={verifierProfile.status === 'approved' ? verifierProfile : undefined} busy={busy} mutate={mutate} />}
      <section className="wp-panel">
        <div className="wp-panel-head"><h2>Workspace settings</h2></div>
        <div className="wp-settings-row"><div><h3>Archive workspace</h3><p>Move this workspace to Forgegentic settings. Its records and deployments are retained.</p></div>
          {!archive ? <button className="wp-button" onClick={() => setArchive(true)}>Archive workspace</button> : <div className="actions">
            <button className="button" onClick={() => setArchive(false)}>Cancel</button>
            <button className="button primary" disabled={busy} onClick={async () => {
              if (await mutate({ action: 'archive-workspace', productId: product.id })) location.assign('/?settings=forgegentic')
            }}>Confirm archive</button>
          </div>}
        </div>
      </section></>}
      {view === 'Work' && <>
      {!newIdea&&<div className="actions"><button className="wp-link" onClick={()=>{setIdeaId(undefined);setBacklog(false)}}>Ideas &amp; work</button>
      <button className="wp-button" aria-pressed={backlog&&!idea} onClick={()=>{setIdeaId(undefined);setBacklog(true)}}><ListOrdered size={16}/>Backlog · {ideas.filter(inBacklog).length}</button></div>}
      {backlog&&!idea&&!newIdea&&<Backlog ideas={ideas} product={product} mutate={mutate} busy={busy} open={setIdeaId} newIdea={()=>openForm(false)}/>}
      {newIdea && <section className="panel" aria-label="Submit a new idea">
        <div className="panel-heading"><h2>{bugForm ? 'Fix bug' : 'New idea'}</h2></div>
        <form className="studio-form studio-create" onSubmit={async event => {
          event.preventDefault()
          const form=new FormData(event.currentTarget)
          const featureId=form.get('featureId')
          const submitter = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')
          const start = bugForm ? submitter !== 'save' : submitter === 'start'
          setReading(true)
          const attachments = []
          try {
            for (const file of files) {
              const data = await encodeFile(file)
              attachments.push({ name: file.name, data })
            }
          } catch {
            setError(files[attachments.length].name + ' could not be read. Remove it or select it again.')
            return
          } finally { setReading(false) }
          const updated = await mutate({ action: 'submit-idea', discoveryLevel:form.get('discoveryLevel') ?? 'owner', workType: bugForm ? 'bug-fix' : undefined, productId: product.id, priority:form.get('priority'), title, description, featureId, files: attachments.length ? attachments : undefined })
          if (updated) {
            const id=updated.submittedId??updated.ideas.filter(item=>item.productId===product.id).at(-1)?.id
            if(!backlog||start)setIdeaId(id)
            if (start && id) {
              const saved = updated.ideas.find(item => item.id === id)
              if (bugForm && saved?.bugFixToken && !saved.workflowChoices?.length) {
                const launched = await mutate({action:'fix-bug',ideaId:id,bugFixToken:saved.bugFixToken})
                if (launched?.candidateError) setError(launched.candidateError)
              } else if (!saved?.pendingFiles && (!bugForm || saved?.bugFixPreview)) {
                await mutate({action:'discover',ideaId:id})
              } else if (bugForm && !saved?.pendingFiles && !saved?.workflowChoices?.length) {
                setError('Bug saved. Refresh the workspace and retry Fix bug.')
              }
            }
            setFiles([]); setTitle(''); setDescription(''); setNewIdea(false)
          }
        }}>
          <label>Idea title<input required maxLength={160} value={title} onChange={e => setTitle(e.target.value)} /></label>
          <label>{bugForm ? 'What went wrong?' : 'Idea brief'}<textarea placeholder={bugForm ? 'Steps to reproduce, expected result and actual result' : undefined} required maxLength={4000} rows={4} value={description} onChange={e => setDescription(e.target.value)} /></label>
          <FilePicker files={files} setFiles={setFiles} busy={busy || reading} />
          {!bugForm && <DiscoveryDetail/>}
          <label>Priority<select name="priority" defaultValue="Normal"><option>High</option><option>Normal</option><option>Low</option></select></label>
          <label>Related feature<select name="featureId"><option value="">None</option>{features.filter(item => !item.retiredAt).map(item =>
            <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          {bugForm && <p>Reproduce, fix and verify. Requested prototypes follow discovery. Deployment requires approval.</p>}
          <div className="actions"><button className="button" type="button" disabled={busy || reading} onClick={() => { setFiles([]); setNewIdea(false) }}>Cancel</button>
            <button className="button primary" disabled={busy || reading || !title.trim() || !description.trim()}>{bugForm ? 'Submit & fix bug' : backlog?'Add to backlog':'Submit idea'}</button>
            <button value={bugForm ? 'save' : 'start'} className="button" disabled={busy||reading||!title.trim()||!description.trim()}>{bugForm ? 'Save for later' : 'Submit & start discovery'}</button></div>
        </form>
      </section>}
      <div>
        {!idea && !newIdea && !backlog && <>
          <div className="summary" aria-label="Workspace activity">
            <div><small>Ideas</small><strong>{ideas.length}</strong></div>
            <div><small>In delivery</small><strong>{ideas.filter(item => item.mission ? item.mission.active : isCandidateRunning(item.latest)).length}</strong></div>
            <div><small>Needs a decision</small><strong>{awaiting.length + reviews.length + ideas.filter(item => item.latest?.status === 'blocked').length}</strong></div>
            <div><small>Features</small><strong>{features.length}</strong></div>
          </div>
          <section className="wp-panel" aria-label="Workspace ideas">
            <div className="wp-panel-head portfolio-controls">
              <div><h2>Ideas &amp; work</h2><small>Open any idea to see its own delivery flow.</small></div>
              <label>Search <input type="search" placeholder="Title or feature" value={search} onChange={event => setSearch(event.target.value)} /></label>
              <label>Stage <select value={stageFilter} onChange={event => setStageFilter(event.target.value)}>
                <option value="">All stages</option>
                {['Idea','Discovery','Prototype','Build','Verify','Decision needed','Review','Deploy','Operate','Released','Stopped'].map(stage => <option key={stage}>{stage}</option>)}
              </select></label>
            </div>
            <div className="portfolio-scroll"><table className="portfolio-table">
              <thead><tr><th>Idea</th><th>Feature</th><th>Stage</th><th>Latest update</th></tr></thead>
              <tbody>{ideas.map(item => {
                const name = features.find(feature => feature.id === item.featureId)?.name ?? '—'
                const stage = item.mission?.stage || (item.lifecycle === 'stopped' ? 'Stopped' : ['checking', 'implemented'].includes(item.localDeployment?.status ?? '') ? 'Operate' : current?.ideaIds?.includes(item.id) ? 'Released'
                  : item.latest?.pr ? 'Deploy' : item.latest?.status === 'blocked' ? 'Decision needed' : ['passed','integrated'].includes(item.latest?.status ?? '') ? 'Review' : item.latest?.phase === 'verifying' ? 'Verify'
                  : item.latest && item.latest.status !== 'idle' ? 'Build' : item.prototype ? 'Prototype' : item.discovery ? 'Discovery' : 'Idea')
                if ((stageFilter && stageFilter !== stage) || !(item.title + ' ' + name).toLowerCase().includes(search.trim().toLowerCase())) return null
                return <tr key={item.id}><td><button className="wp-link" onClick={() => setIdeaId(item.id)}>{item.title}</button></td>
                  <td>{name}</td><td>{stage}</td><td>{item.mission ? item.mission.label : stage === 'Operate' ? ideaStatus(item) : stage === 'Review' ? 'Ready for review' : stage === 'Deploy' ? 'Draft PR published' : item.latest?.status || ideaStatus(item)}</td></tr>
              })}</tbody>
            </table><p className="wp-empty">{ideas.length ? 'No matches. Try another search or stage.' : 'Submit your first idea to start discovery.'}</p></div>
          </section>
        </>}
        {idea?.mission && <MissionDetails mission={idea.mission} title={idea.title} />}
        {idea && <StagePanel ideas={ideas} error={error} open={setIdeaId} key={idea.id} idea={idea} product={product} busy={busy} mutate={mutate}
          candidateBuild={Boolean(idea.planned || studio?.candidateBuild || verifierProfile?.status === 'approved')}
          verifier={verifierProfile} openSettings={() => setView('Settings')} />}
      </div>
      </>}
    </>}
  </main>
}
