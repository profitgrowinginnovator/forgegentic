import { useId, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Candidate } from './CandidatePanel'

const tabs = ['Changes', 'Project documents', 'Verification'] as const
const documentViews = ['Preview', 'Source', 'Diff'] as const

export default function CandidateReview({ candidate, busy, deployment, onRework, onPublish, onHistory }: {
  candidate: Candidate
  busy: boolean
  deployment?: { approved: boolean; approve: () => Promise<boolean>; open: () => void }
  onRework: (feedback: string, path?: string) => Promise<void>
  onPublish: () => Promise<void>
  onHistory: (attempt?: number) => Promise<void>
}) {
  const id = useId()
  const [tab, setTab] = useState<typeof tabs[number]>('Changes')
  const [path, setPath] = useState('')
  const [format, setFormat] = useState<typeof documentViews[number]>('Preview')
  const [decision, setDecision] = useState<'rework' | 'approve'>()
  const [feedback, setFeedback] = useState('')
  const documents = candidate.documents ?? []
  const document = documents.find(item => item.path === path) ?? documents[0]
  const attached = tab === 'Project documents' ? document?.path : undefined
  const previous = candidate.previousAttempt !== undefined
  const canRework = !previous && !candidate.pr && !deployment?.approved
  const pr = candidate.pr?.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/)?.[0]

  return <section className="candidate-review" aria-label="Candidate review">
    <div className="candidate-review-heading">
      <h3>{previous ? 'Previous candidate' : 'Review verified changes'}</h3>
      <p>Verified commit <code>{candidate.commit}</code></p>
      {previous && <button className="button" disabled={busy} onClick={() => void onHistory()}>Return to current candidate</button>}
    </div>
    <div className="candidate-review-tabs" role="tablist" aria-label="Candidate review">
      {tabs.map((title, index) => <button key={title} id={`${id}-tab-${index}`} type="button" className="button" role="tab"
        aria-selected={tab === title} aria-controls={`${id}-panel-${index}`} tabIndex={tab === title ? 0 : -1}
        onClick={() => setTab(title)} onKeyDown={event => {
          const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
          if (!offset && event.key !== 'Home' && event.key !== 'End') return
          event.preventDefault()
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + offset + tabs.length) % tabs.length
          setTab(tabs[next])
          event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
        }}>{title}</button>)}
    </div>
    {tabs.map((title, index) => <div key={title} id={`${id}-panel-${index}`} role="tabpanel"
      aria-labelledby={`${id}-tab-${index}`} hidden={tab !== title} className="candidate-review-panel">
      {title === 'Changes' && <>
        {candidate.repository && <p>{candidate.repository} · <code>{candidate.head}</code> → <code>{candidate.base}</code></p>}
        <h4>{candidate.changedPaths?.length ?? 0} changed files</h4>
        <ul>{candidate.changedPaths?.map(file => <li key={file}><code>{file}</code></li>)}</ul>
        {candidate.diff && <details><summary>View candidate diff</summary><pre>{candidate.diff}</pre></details>}
      </>}
      {title === 'Project documents' && (document ? <>
        <div className="candidate-review-documents">
          <div role="group" aria-label="Project documents">
            {documents.map(item => <button key={item.path} type="button" className="button"
              aria-pressed={document.path === item.path} onClick={() => { setPath(item.path); setFormat('Preview') }}>{item.path}</button>)}
          </div>
          <div className="candidate-review-document">
            <code>{document.path}</code>
            <div className="candidate-review-tabs" role="group" aria-label="Document view">
              {documentViews.map(view => <button key={view} type="button" className="button" aria-pressed={format === view}
                onClick={() => setFormat(view)}>{view}</button>)}
            </div>
            {format === 'Preview' && (document.source !== undefined
              ? <div className="candidate-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml
                disallowedElements={['img']} unwrapDisallowed components={{
                  a: ({ href, children }) => href && /^https?:\/\//i.test(href)
                    ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>,
                }}>{document.source}</ReactMarkdown></div>
              : <p>{document.unavailable}</p>)}
            {format === 'Source' && (document.source === undefined ? <p>{document.unavailable}</p> : <pre>{document.source}</pre>)}
            {format === 'Diff' && (document.diff ? <pre>{document.diff}</pre> : <p>Document diff unavailable.</p>)}
            {format === 'Preview' && candidate.checks && <button className="button"
              onClick={() => setTab('Verification')}>View candidate verification</button>}
          </div>
        </div>
        {(candidate.documentCount ?? 0) > documents.length && <p>Showing {documents.length} of {candidate.documentCount} changed Markdown files.</p>}
      </> : <p>This candidate has no changed Markdown files.</p>)}
      {title === 'Verification' && <>
        {candidate.checkResults && <ul>{([
          ['code', 'Code tests'], ['functional', 'Functional tests'], ['security', 'Security checks'], ['performance', 'Performance tests'],
        ] as const).map(([key, label]) => <li key={key}>{label} · {candidate.checkResults?.[key] ?? 'No result recorded'}</li>)}</ul>}
        {candidate.checks ? <details open><summary>Verification output</summary><pre>{candidate.checks}</pre></details>
          : <p>No verification output recorded.</p>}
      </>}
    </div>)}
    {!previous && !!candidate.history?.length && <details className="candidate-review-panel">
      <summary>Review history</summary>
      <ul>{candidate.history.map(entry => <li key={entry.previousAttempt}>
        <p>{entry.feedback}{entry.path && <> · <code>{entry.path}</code></>}</p>
        <button className="button" disabled={busy} onClick={() => void onHistory(entry.previousAttempt)}>
          Review previous candidate <code>{entry.commit.slice(0, 12)}</code>
        </button>
      </li>)}</ul>
    </details>}
    {!previous && <div className="candidate-review-actions">
      {decision === 'rework' && <form className="studio-form studio-decision" onSubmit={async event => {
        event.preventDefault()
        if (!busy && feedback.trim()) await onRework(feedback.trim(), attached)
      }}>
        <label>What should change?<textarea required maxLength={4000} rows={4} value={feedback} onChange={event => setFeedback(event.target.value)} /></label>
        {attached && <p>Attached document <code>{attached}</code></p>}
        <div className="actions">
          <button className="button" type="button" onClick={() => setDecision(undefined)}>Cancel</button>
          <button className="button primary" disabled={busy || !feedback.trim()}>Send feedback and rebuild</button>
        </div>
      </form>}
      {decision === 'approve' && <div className="studio-form studio-decision">
        <p>Approve commit <code>{candidate.commit}</code> {deployment ? 'for the verified deployment target.' : 'and publish it as a draft GitHub pull request.'}</p>
        <div className="actions">
          <button className="button" onClick={() => setDecision(undefined)}>Cancel</button>
          <button className="button primary" disabled={busy} onClick={async () => {
            if (deployment) {
              if (await deployment.approve()) setDecision(undefined)
            } else await onPublish()
          }}>{deployment ? 'Confirm deployment approval' : 'Publish draft pull request'}</button>
        </div>
      </div>}
      {!decision && <div className="actions">
        {candidate.publicationError && !deployment && <p role="status">{candidate.publicationError}</p>}
        {pr && <a href={pr} target="_blank" rel="noreferrer">Open draft pull request</a>}
        {canRework && <button className="button" disabled={busy}
          onClick={() => setDecision('rework')}>Request rework</button>}
        {deployment?.approved ? <button className="button primary" onClick={deployment.open}>Open Deploy</button> :
          (deployment || candidate.approvalKey && !pr) && <button className="button primary" disabled={busy}
            onClick={() => setDecision('approve')}>{deployment ? 'Approve for deployment' : 'Approve for draft pull request'}</button>}
      </div>}
    </div>}
  </section>
}
