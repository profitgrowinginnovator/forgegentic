import { useState } from 'react'
import { ArrowUpRight, Box, RotateCcw } from 'lucide-react'
import type { StudioMutation, WorkspaceReleaseState } from './studio-types'

export default function StudioReleasePanel({ product, ideas, docker, busy, mutate }: {
  product: WorkspaceReleaseState; ideas: { id: string; title: string; lifecycle?: string }[]; docker: boolean; busy: boolean; mutate: StudioMutation
}) {
  const [selected, setSelected] = useState<string>()
  const [add, setAdd] = useState(false)
  const [featureIds, setFeatureIds] = useState<string[]>([])
  const [ideaIds, setIdeaIds] = useState<string[]>([])
  const [decision, setDecision] = useState<'rollback' | 'changes' | 'deploy' | 'stop'>()
  const [reason, setReason] = useState('')
  const buildEnabled = product.localRelease?.buildEnabled === true
  const releases = product.releases ?? []
  const release = releases.find(item => item.id === selected) ?? releases.at(-1)
  const env = product.environment
  const current = releases.find(item => item.id === env?.current?.releaseId)
  const previous = releases.find(item => item.id === env?.previous)
  const test = product.test
  const expected = env?.current?.id ?? null
  const verified = release && test?.releaseId === release.id && test?.status === 'running' && test.healthy && release.verification?.testId === test.id
  const approved = verified && release?.approval?.status === 'approved' && release.approval.expected === expected && release.approval.testId === test?.id
  const perform = (action: string, data: Record<string, unknown> = {}) => mutate({ action, productId: product.id, ...data })
  const locked = busy || !docker || Boolean(env?.operation)

  return <>
    {!docker && <p className="studio-note">Enable the local Docker provider to register images, start test builds, deploy or roll back.</p>}
    <div className="wp-grid">
      <section className="wp-panel">
        <div className="wp-panel-head"><h2>Environments</h2></div>
        <div className="wp-content studio-stage-section">
          <h3>Local candidate</h3>
          {current && env?.current ? <>
            <p><strong>{current.version}</strong> · {env.current.healthy ? 'Healthy at last check' : 'Unhealthy at last check'}</p>
            <p>Checked <time dateTime={env.current.checkedAt}>{env.current.checkedAt}</time></p>
            {env.current.url && <a className="wp-link" href={env.current.url} target="_blank" rel="noopener noreferrer">Open environment <ArrowUpRight size={14} /></a>}
            <div className="wp-actions">
              <button className="wp-button" disabled={locked} onClick={() => void perform('check-environment')}>Check health</button>
              {previous && <button className="wp-button" disabled={locked} onClick={() => { setDecision('rollback'); setReason('') }}><RotateCcw size={15} /> Roll back release</button>}
              <button className="wp-button" disabled={locked} onClick={() => setDecision('stop')}>Stop environment</button>
            </div>
          </> : <p>No release is running.</p>}
          {decision === 'rollback' && previous && <form className="studio-form studio-decision" onSubmit={async event => {
            event.preventDefault()
            if (await perform('rollback-release', { releaseId: previous.id, expected, reason })) setDecision(undefined)
          }}>
            <p>Replace {current?.version} with {previous.version}. The current release stays in place until the replacement passes its health check.</p>
            <label>Rollback reason<textarea required maxLength={500} rows={2} value={reason} onChange={event => setReason(event.target.value)} /></label>
            <div className="wp-actions"><button type="button" className="wp-button" onClick={() => setDecision(undefined)}>Cancel</button>
              <button className="wp-button danger" disabled={locked || !reason.trim()}>Confirm rollback</button></div>
          </form>}
          {decision === 'stop' && <div className="studio-form studio-decision">
            <p>Stop {current?.version} in Local candidate?</p>
            <div className="wp-actions"><button className="wp-button" onClick={() => setDecision(undefined)}>Cancel</button>
              <button className="wp-button danger" disabled={locked} onClick={async () => {
                if (await perform('stop-environment')) setDecision(undefined)
              }}>Confirm stop</button></div>
          </div>}
          {env?.operation && <p className="studio-note">A {env.operation.type} is pending. <button className="wp-button" disabled={busy || !docker} onClick={() => void perform('resume-deployment')}>Resume operation</button></p>}
          {!!product.cleanup?.length && <p className="studio-note">A previous container needs cleanup. <button className="wp-button" disabled={locked} onClick={() => void perform('cleanup-environment')}>Clean up old containers</button></p>}
        </div>
        {test && <div className="wp-content studio-stage-section">
          <h3>Isolated test build</h3>
          <p>{releases.find(item => item.id === test.releaseId)?.version} · {test.status}{test.healthy ? ' · Healthy' : ''}</p>
          {test.error && <p className="error">{test.error}</p>}
          <div className="wp-actions">
            {test.url && <a href={test.url} target="_blank" rel="noopener noreferrer" className="wp-button">Open test build <ArrowUpRight size={15} /></a>}
            <button className="wp-button" disabled={locked} onClick={() => void perform('stop-test')}>Stop test build</button>
          </div>
        </div>}
      </section>
      <section className="wp-panel">
        <div className="wp-panel-head"><h2>Release history</h2><button className="wp-button" disabled={locked} onClick={() => setAdd(!add)}>Register release</button></div>
        {add && <form className="studio-form studio-create" onSubmit={async event => {
          event.preventDefault()
          const fields = Object.fromEntries(new FormData(event.currentTarget))
          if (await perform(buildEnabled ? 'build-release' : 'register-release', { ...fields, featureIds, ideaIds })) { setAdd(false); setFeatureIds([]); setIdeaIds([]); setSelected(undefined) }
        }}>
          <label>Version<input name="version" required /></label>
          {!buildEnabled && <label>Local image<input name="image" required /></label>}
          <label>Git revision<input name="revision" required pattern="[a-f0-9]{40}([a-f0-9]{24})?" title="Enter a full 40- or 64-character lowercase Git revision" /></label>
          {!buildEnabled && <>
            <label>Container port<input name="port" required type="number" min={1} max={65535} defaultValue={8080} /></label>
            <label>Health path<input name="healthPath" required defaultValue="/" /></label>
          </>}
          {product.features?.filter(feature => !feature.retiredAt).map(feature =>
            <label className="studio-inline-check" key={feature.id}><input type="checkbox" checked={featureIds.includes(feature.id)}
              onChange={event => setFeatureIds(event.target.checked ? [...featureIds, feature.id] : featureIds.filter(id => id !== feature.id))} />{feature.name}</label>
          )}
          {!!ideas.length && <fieldset><legend>Included work</legend>
            {ideas.filter(idea => idea.lifecycle !== 'stopped').map(idea => <label key={idea.id} className="studio-inline-check">
              <input type="checkbox" checked={ideaIds.includes(idea.id)} onChange={event =>
                setIdeaIds(event.target.checked ? [...ideaIds, idea.id] : ideaIds.filter(id => id !== idea.id))} />{idea.title}
            </label>)}
          </fieldset>}
          <button className="wp-button primary" disabled={locked}>{buildEnabled ? 'Build release' : 'Save release'}</button>
        </form>}
        {releases.length ? releases.slice().reverse().map(item =>
          <button key={item.id} className={`wp-row ${release?.id === item.id ? 'chosen' : ''}`}
            onClick={() => { setSelected(item.id); setDecision(undefined) }}><Box size={16} /><strong>{item.version}</strong>
            <span>{item.id === current?.id ? 'Running' : item.verification ? 'Verified test' : 'Registered'}</span></button>
        ) : <p className="wp-empty">No releases registered.</p>}
        {!!env?.history.length && <ul className="studio-release-history">{env.history.slice().reverse().map((event, index) =>
          <li key={index}><strong>{event.type} · {releases.find(item => item.id === event.releaseId)?.version}</strong>
            {event.from && <> from {releases.find(item => item.id === event.from)?.version}</>} · {event.outcome}
            {event.reason && <p>{event.reason}</p>}{event.detail && <p>{event.detail}</p>}</li>
        )}</ul>}
      </section>
    </div>
    {release && <section className="wp-panel" aria-label="Test and deployment review">
      <div className="wp-panel-head"><h2>Test and deployment review · {release.version}</h2></div>
      <div className="wp-content studio-stage-section">
        <p>Git revision <code>{release.revision}</code></p>
        <p>Image <code>{release.imageId}</code></p>
        <p>Target Local candidate · {current ? `Currently running ${current.version}` : 'No running release'}</p>
        {release.verification && <p>Independent HTTP health verification recorded at {release.verification.at}.</p>}
        {release.approval?.status === 'changes-requested' && <p className="studio-note">Changes requested · {release.approval.feedback}</p>}
        {approved && <p className="studio-note">Approved for Local candidate at the current environment version.</p>}
        <div className="wp-actions">
          {(!test || test.status !== 'running') && <button className="wp-button" disabled={locked || Boolean(test && test.releaseId !== release.id)}
            onClick={() => void perform('start-test', { releaseId: release.id })}>Start test build</button>}
          {test?.releaseId === release.id && test.status === 'running' && <button className="wp-button" disabled={locked}
            onClick={() => void perform('verify-test', { releaseId: release.id })}>Verify test build</button>}
          {verified && !approved && release.approval?.status !== 'changes-requested' && <button className="wp-button primary" disabled={locked}
            onClick={() => void perform('decide-release', { releaseId: release.id, decision: 'approve', expected })}>Approve deployment</button>}
          <button className="wp-button" disabled={locked} onClick={() => { setDecision('changes'); setReason('') }}>Request changes</button>
          {approved && current?.id !== release.id && <button className="wp-button primary" disabled={locked}
            onClick={() => setDecision('deploy')}>Deploy to Local candidate</button>}
        </div>
        {decision === 'changes' && <form className="studio-form studio-decision" onSubmit={async event => {
          event.preventDefault()
          if (await perform('decide-release', { releaseId: release.id, decision: 'request-changes', feedback: reason, expected })) setDecision(undefined)
        }}>
          <label>What needs to change?<textarea required maxLength={500} rows={2} value={reason} onChange={event => setReason(event.target.value)} /></label>
          <div className="wp-actions"><button type="button" className="wp-button" onClick={() => setDecision(undefined)}>Cancel</button>
            <button className="wp-button primary" disabled={locked || !reason.trim()}>Send feedback</button></div>
        </form>}
        {decision === 'deploy' && <div className="studio-form studio-decision">
          <p>Deploy {release.version} to Local candidate? The candidate must pass health checks before it replaces the current release.</p>
          <div className="wp-actions"><button className="wp-button" onClick={() => setDecision(undefined)}>Cancel</button>
            <button className="wp-button primary" disabled={locked} onClick={async () => {
              if (await perform('deploy-release', { releaseId: release.id, expected })) setDecision(undefined)
            }}>Confirm deployment</button></div>
        </div>}
      </div>
    </section>}
  </>
}
