import { useState } from 'react'
import { ArrowLeft, Check, FlaskConical } from 'lucide-react'

export type WorkspaceTest = 'prototype' | 'build'

export function testUrl(test: WorkspaceTest) {
  return `/?preview=workspace&test=${test}`
}

export function testFromLocation(): WorkspaceTest | undefined {
  const test = new URLSearchParams(location.search).get('test')
  return test === 'prototype' || test === 'build' ? test : undefined
}

export default function WorkspaceTestPreview({ kind, leave }: {
  kind: WorkspaceTest
  leave: (result?: string) => void
}) {
  const prototype = kind === 'prototype'
  const [draft, setDraft] = useState('')
  const [feedback, setFeedback] = useState('')
  const [failures, setFailures] = useState(0)
  const [recovered, setRecovered] = useState(false)

  return <div className="wp-test-shell">
    <header className="wp-top"><div><FlaskConical size={16} /><strong>{prototype ? 'Prototype sandbox' : 'Test environment'}</strong></div>
      <span>{prototype ? 'Sample prototype · Revision 2' : 'Sample test build · v0.2.1'}</span></header>
    <main className="wp-main">
      <button className="wp-link wp-back-test" onClick={() => leave()}><ArrowLeft size={16} />{prototype ? 'Back to prototype review' : 'Back to verification'}</button>
      <div className="wp-heading"><div>
        <h1>{prototype ? 'Preview feedback panel' : 'Grouped health incidents'}</h1>
        <p>{prototype ? 'Explore this sample prototype separately from the approval form.'
          : 'Exercise this sample candidate in an isolated test environment before deployment.'}</p>
      </div></div>
      {prototype ? <section className="wp-panel">
        <div className="wp-panel-head"><h2>Feedback on this preview</h2></div>
        <div className="wp-content wp-test-content">
          <p>Try adding a note, or leave without submitting anything.</p>
          <form className="wp-test-form" onSubmit={event => {
            event.preventDefault()
            if (!draft.trim()) return
            setFeedback(draft.trim())
            setDraft('')
          }}>
            <label>Preview note<textarea rows={3} value={draft} onChange={event => setDraft(event.target.value)} /></label>
            <div className="wp-actions">
              <button type="button" className="wp-button" onClick={() => setDraft('')}>Discard note</button>
              <button className="wp-button" disabled={!draft.trim()}>Post test note</button>
            </div>
          </form>
          {feedback && <p role="status"><Check size={15} /> Test note recorded: “{feedback}”</p>}
        </div>
      </section> : <section className="wp-panel">
        <div className="wp-panel-head"><h2>Local test instance</h2><span className={'wp-badge ' + (failures && !recovered ? 'attention' : 'good')}><i />{failures && !recovered ? 'Unhealthy' : 'Healthy'}</span></div>
        <div className="wp-content wp-test-content">
          <p>Run two failed checks and confirm that they count as one incident. Then restore health to close it.</p>
          <dl className="wp-deployment-facts">
            <div><dt>Failed checks</dt><dd>{failures}</dd></div>
            <div><dt>Incidents</dt><dd>{failures ? 1 : 0}</dd></div>
            <div><dt>Incident status</dt><dd>{recovered ? 'Resolved' : failures ? 'Open' : '—'}</dd></div>
          </dl>
          <div className="wp-actions">
            <button className="wp-button" disabled={recovered} onClick={() => setFailures(count => count + 1)}>Simulate failed check</button>
            <button className="wp-button" disabled={!failures || recovered} onClick={() => setRecovered(true)}>Restore health</button>
            <button className="wp-button" onClick={() => { setFailures(0); setRecovered(false) }}>Reset test</button>
          </div>
        </div>
      </section>}
      <div className="wp-actions">
        <button className="wp-button" onClick={() => leave()}>Cancel test</button>
        <button className="wp-button primary" disabled={!prototype && (failures < 2 || !recovered)}
          onClick={() => leave(prototype ? feedback ? 'Prototype explored and a sample note posted.' : 'Prototype explored.' :
            `${failures} failed checks grouped into one incident; health restored.`)}>Finish test</button>
      </div>
    </main>
  </div>
}
