import DesignViewer from './DesignViewer'
import ScreenPrototype, { prototypeScreens } from './ScreenPrototype'
import { useState } from 'react'
import { Expand, FileText, PanelsTopLeft } from 'lucide-react'
import type { Prototype } from './studio-types'
import AttachmentPrototype, { isAttachmentPrototype } from './AttachmentPrototype'
import ChecklistPrototype from './ChecklistPrototype'
export default function PrototypeReview({ draft, url, ideaId, onReady }: { draft: Prototype; url: string; ideaId?: string; onReady?: (digest:string) => void }) {
  const screens = prototypeScreens(draft)
  const attachments = !screens && isAttachmentPrototype(draft)
  const checklist =
    draft.acceptance?.some((s) => /\bchecklist\b/i.test(s)) &&
    draft.acceptance.some((s) => /\b(add|complete)\b/i.test(s))
  const html = draft.artifact?.html
  const visual = draft.design || screens || attachments || checklist || !!html
  const [report, show] = useState(!visual)
  return (
    <>
      <div className="actions">
        {visual && (
          <button className="wp-button" aria-pressed={!report} onClick={() => show(false)}>
            <PanelsTopLeft size={16} />
            Test prototype
          </button>
        )}
        <button className="wp-button" aria-pressed={report} onClick={() => show(true)}>
          <FileText size={16} />
          Work report
        </button>
        {visual && (
          <a className="wp-link" href={url} target="_blank" rel="noreferrer">
            <Expand size={16} />
            Expand
          </a>
        )}
      </div>
      {visual && (
        <div hidden={report}>
          {draft.design && ideaId ? <DesignViewer draft={draft} ideaId={ideaId} onReady={onReady}/> : screens ? <ScreenPrototype screens={screens} /> : attachments ? (
            <AttachmentPrototype digest={draft.digest} />
          ) : html ? (
            <iframe
              title="Generated preview"
              sandbox="allow-scripts"
              referrerPolicy="no-referrer"
              srcDoc={html}
              width="100%"
              height="260"
            />
          ) : (
            <ChecklistPrototype digest={draft.digest} />
          )}
        </div>
      )}
      <section hidden={!report} className="wp-panel wp-content">
        <h3>Implementation report</h3>
        <p>{draft.brief}</p>
        {draft.changes && <p>{draft.changes}</p>}
        <h4>What needs to change</h4>
        <ol>
          {draft.steps?.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
        <h4>Acceptance criteria</h4>
        <ul>
          {draft.acceptance?.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
        {draft.additionalInstructions && <p className="submitted-text"><strong>Additional instructions</strong>{'\n'}{draft.additionalInstructions}</p>}
        {draft.clarifications?.map((c) => (
          <p className="submitted-text" key={c.question}>
            <strong>{c.question}</strong> {c.answer}
          </p>
        ))}
      </section>
    </>
  )
}
