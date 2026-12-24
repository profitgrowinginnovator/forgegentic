import DesignViewer from './DesignViewer'
import ScreenPrototype, { prototypeScreens } from './ScreenPrototype'
import { useEffect, useRef, useState } from 'react'
import type { Prototype } from './studio-types'
import { workspaceUrl } from './studio-navigation'
import AttachmentPrototype, { isAttachmentPrototype } from './AttachmentPrototype'
import ChecklistPrototype from './ChecklistPrototype'

export default function StudioPrototypeTest({ productId, ideaId }: { productId: string | null; ideaId: string }) {
  const [draft, setDraft] = useState<Prototype>()
  const [checked, setChecked] = useState<number[]>([])
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const [shipments, setShipments] = useState<number[]>([])
  const html = draft?.artifact?.html
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (!html || event.source !== frame.current?.contentWindow || event.origin !== 'null' ||
        event.data?.spec !== draft?.artifact?.specSha256 || !Number.isSafeInteger(event.data.units)) return
      setShipments(previous => [...previous, event.data.units])
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [draft, html])
  let remaining = 8
  let rejected = false
  for (const units of shipments) {
    if (units > remaining) rejected = true
    else remaining -= units
  }
  const screens = prototypeScreens(draft)
  const attachments = !draft?.design && !screens && isAttachmentPrototype(draft)
  const checklist = !draft?.design && !screens && !attachments && !html && draft?.acceptance.some(item => /\bchecklist\b/i.test(item)) &&
    draft.acceptance.some(item => /\b(add|complete)\b/i.test(item))
  const back = workspaceUrl(productId ?? 'products') + '&view=Work&idea=' + encodeURIComponent(ideaId)
  useEffect(() => {
    setChecked([])
    setShipments([])
    setDraft(undefined)
    const controller = new AbortController()
    fetch('/api/v1/studio', { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('The workspace is unavailable.')
      const data = await response.json()
      const idea = data.ideas.find((item: { id: string; productId: string }) => item.id === ideaId && item.productId === productId)
      const revision = new URLSearchParams(location.search).get('revision')
      if (!idea?.prototype || idea.prototype.invalid || idea.prototype.digest !== revision) throw new Error('This prototype revision is unavailable. Open the current revision from Work.')
      setDraft(idea.prototype)
    }).catch(error => { if (!controller.signal.aborted) setError(error.message) })
    return () => controller.abort()
  }, [ideaId, productId])

  async function finish() {
    if (!draft) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/v1/studio', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'test-prototype', ideaId, digest: draft.digest, checked, note, shipments }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error)
      location.assign(back)
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not record the walkthrough.')
    } finally { setBusy(false) }
  }

  return <div className="wp-test-shell">
    <header className="wp-top"><strong>{screens || checklist || attachments ? 'Interactive prototype' : 'Prototype walkthrough'}</strong>{draft && <span>Revision {draft.revision}</span>}</header>
    <main className="wp-main">
      <a className="wp-link wp-back-test" href={back}>← Back to prototype review</a>
      <h1>{draft?.title ?? 'Prototype walkthrough'}</h1>
      {error && <p role="alert" className="error">{error}</p>}
      {draft?.design && <DesignViewer key={draft.digest} ideaId={ideaId} draft={draft}/> }
      {!draft?.design && screens && draft && <ScreenPrototype key={draft.digest} screens={screens} />}
      {html && !screens && <>
        <p>Use synthetic data to try a valid quantity and one above the remaining capacity.</p>
        <iframe ref={frame} title="Generated preview" sandbox="allow-scripts" referrerPolicy="no-referrer"
          srcDoc={html} width="100%" height="210" />
        <p role="status">Valid input {remaining < 8 ? 'recorded' : 'pending'} · Over-capacity test {rejected ? 'passed' : 'pending'}</p>
      </>}
      {draft && attachments && <AttachmentPrototype key={draft.digest} digest={draft.digest} />}
      {draft && checklist && <ChecklistPrototype key={draft.digest} digest={draft.digest} />}
      {draft && <section className="wp-panel">
        <div className="wp-panel-head"><h2>Walk through the proposed behavior</h2></div>
        <div className="wp-content studio-stage-section">
          <p>{draft.brief}</p>
          {draft.changes && <p className="studio-note">Requested changes · {draft.changes}</p>}
          <p>Testing is optional. To save your results, check each item and select <strong>Finish walkthrough</strong> to return to review.</p>
          <p role="status">{checked.length} of {draft.steps.length} checked</p>
          <ol className="studio-walkthrough">
            {draft.steps.map((step, index) => <li key={index}>
              <button className="wp-button" aria-pressed={checked.includes(index)} onClick={() =>
                setChecked(checked.includes(index) ? checked.filter(item => item !== index) : [...checked, index])}>
                {checked.includes(index) ? '✓' : '○'} {step}
              </button>
            </li>)}
          </ol>
          <details><summary>Discovery answers and acceptance criteria</summary>
            {draft.additionalInstructions && <p className="submitted-text">Additional instructions{'\n'}{draft.additionalInstructions}</p>}
            <dl>{draft.clarifications?.map(item => <div key={item.question}><dt>{item.question}</dt><dd className="submitted-text">{item.answer}</dd></div>)}</dl>
            <ul>{draft.acceptance.map(item => <li key={item}>{item}</li>)}</ul>
          </details>
          <label className="studio-form">Test note (optional)<textarea value={note} maxLength={500} rows={2} onChange={event => setNote(event.target.value)} /></label>
          <div className="wp-actions"><a className="wp-button" href={back}>Cancel test</a>
            <button className="wp-button primary" disabled={busy || Boolean(html && (!rejected || remaining === 8)) || checked.length !== draft.steps.length} onClick={() => void finish()}>Finish walkthrough</button></div>
        </div>
      </section>}
    </main>
  </div>
}
