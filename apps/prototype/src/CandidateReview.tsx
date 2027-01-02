import { ApprovalNotice } from './ReleaseHandoff'
import BrowserReview from './BrowserReview'
import ChangeRequest from './ChangeRequest'
import { useId, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CandidateContent, CandidateDisclosure, type LoadContent } from './CandidateContent'
import type { Candidate } from './CandidatePanel'

const tabs = ['Changes', 'Project documents', 'Verification'] as const
const documentViews = ['Preview', 'Source', 'Diff'] as const

export default function CandidateReview({ candidate, busy, deployment, onFiles,existing,revision,error,onRework, onPublish, onHistory, loadContent }: {
  candidate: Candidate
  busy: boolean
  deployment?: { approved: boolean; approve: () => Promise<boolean>; open: () => void }
  onFiles:(note:string,files:File[])=>Promise<void>
  existing?:string[]
  revision?:number
  error?:string
  onRework: (feedback: string, path?: string) => Promise<void>
  onPublish: () => Promise<void>
  onHistory: (attempt?: number) => Promise<void>
  loadContent: LoadContent
}) {
  const id = useId()
  const [tab, setTab] = useState<typeof tabs[number]>('Changes')
  const [path, setPath] = useState('')
  const [format, setFormat] = useState<typeof documentViews[number]>('Preview')
  const [decision, setDecision] = useState<'rework' | 'approve'>()
  const documents = candidate.documents ?? []
  const document = documents.includes(path) ? path : undefined
  const attached = tab === 'Project documents' ? document : undefined
  const previous = candidate.previousAttempt !== undefined
  const canRework = !previous && !candidate.pr && !deployment?.approved
  const pr = candidate.pr?.match(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/)?.[0]

  return <section className="candidate-review" aria-label="Candidate review">
    <div className="candidate-review-heading">
      <h3>{previous ? 'Previous candidate' : 'Review verified changes'}</h3>
      <p>Verified commit <code>{candidate.commit}</code></p>
      {previous && <button className="button" disabled={busy} onClick={() => void onHistory()}>Return to current candidate</button>}
    </div>
    {candidate.browserReview && <BrowserReview key={candidate.browserReview.commit} evidence={candidate.browserReview}/>}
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
        <ul className="candidate-review-files">{candidate.changedPaths?.map(file => <li key={file}>
          <CandidateDisclosure label={<code>{file}</code>} load={loadContent} kind="diff" path={file} />
        </li>)}</ul>
      </>}
      {title === 'Project documents' && (documents.length ? <>
        <div className="candidate-review-documents">
          <div role="group" aria-label="Project documents">
            {documents.map(item => <button key={item} type="button" className="button"
              aria-pressed={document === item} onClick={() => { setPath(item); setFormat('Preview') }}>{item}</button>)}
          </div>
          <div className="candidate-review-document">
            {document ? <><code>{document}</code>
            <div className="candidate-review-tabs" role="group" aria-label="Document view">
              {documentViews.map(view => <button key={view} type="button" className="button" aria-pressed={format === view}
                onClick={() => setFormat(view)}>{view}</button>)}
            </div>
            {tab === 'Project documents' && (format === 'Diff'
              ? <CandidateContent key={document + ':diff'} load={loadContent} kind="diff" path={document} />
              : <CandidateContent key={document + ':markdown'} load={loadContent} kind="markdown" path={document}>
                {source => format === 'Source' ? <pre>{source}</pre> :
                  <div className="candidate-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml
                    disallowedElements={['img']} unwrapDisallowed components={{
                      a: ({ href, children }) => href && /^https?:\/\//i.test(href)
                        ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>,
                    }}>{source}</ReactMarkdown></div>}
              </CandidateContent>)}
            {format === 'Preview' && candidate.hasVerificationOutput && <button className="button"
              onClick={() => setTab('Verification')}>View candidate verification</button>}
            </> : <p>Select a Markdown file to open its preview.</p>}
          </div>
        </div>
      </> : <p>This candidate has no changed Markdown files.</p>)}
      {title === 'Verification' && <>
        {candidate.checkResults && <ul>{([
          ['code', 'Code tests'], ['functional', 'Functional tests'], ['security', 'Security checks'], ['performance', 'Performance tests'],
        ] as const).map(([key, label]) => <li key={key}>{label} · {candidate.checkResults?.[key] ?? 'No result recorded'}</li>)}</ul>}
        {candidate.hasVerificationOutput ? <CandidateDisclosure label="Verification output" load={loadContent} kind="verification" />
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
      {!deployment && !pr && candidate.approvalKey && !decision &&
        <p>Approve this verified commit to open a pull request and merge it after GitHub’s checks and required reviews pass.
          {candidate.releasePlan?.tag && <> This also approves release <code>{candidate.releasePlan.tag}</code>.</>}
          {candidate.releasePlan?.mode === 'workflow' && <> This also approves the <code>{candidate.releasePlan.workflow}</code> release workflow.</>}
          <ApprovalNotice plan={candidate.releasePlan} />
        </p>}
      {decision === 'rework' && <ChangeRequest title="Rework build" action="Send feedback and rebuild" {...{existing,revision,error,busy}}
        context={attached?'Attached document · '+attached:undefined}
        close={()=>setDecision(undefined)} submit={(note,files)=>files.length?onFiles(note+(attached?' · '+attached:''),files):onRework(note,attached)}/>}
      {decision === 'approve' && deployment && <div className="studio-form studio-decision">
        <p>Approve commit <code>{candidate.commit}</code> for the verified deployment target.</p>
        <div className="actions">
          <button className="button" onClick={() => setDecision(undefined)}>Cancel</button>
          <button className="button primary" disabled={busy} onClick={async () => {
            if (await deployment.approve()) setDecision(undefined)
          }}>Confirm deployment approval</button>
        </div>
      </div>}
      {!decision && <div className="actions">
        {candidate.publicationError && !deployment && <p role="status">{candidate.publicationError}</p>}
        {pr && <a href={pr} target="_blank" rel="noreferrer">Open pull request</a>}
        {canRework && <button className="button" disabled={busy}
          onClick={() => setDecision('rework')}>Request rework</button>}
        {deployment?.approved ? <button className="button primary" onClick={deployment.open}>Open Deploy</button> :
          (deployment || candidate.approvalKey && candidate.releasePlan && !pr) && <button className="button primary" disabled={busy}
            onClick={() => deployment ? setDecision('approve') : void onPublish()}>
            {deployment ? 'Approve for deployment' : 'Approve deploy'}</button>}
      </div>}
    </div>}
  </section>
}
