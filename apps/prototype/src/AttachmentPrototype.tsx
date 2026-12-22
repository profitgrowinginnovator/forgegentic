import { useId, useState, type FormEvent } from 'react'
import { Paperclip, X } from 'lucide-react'
import type { Prototype } from './studio-types'

type Attachment = { name: string; size: number; modified: number }
type SampleIdea = { title: string; brief: string; files: Attachment[] }

export function isAttachmentPrototype(draft?: Prototype) {
  if (!draft || draft.artifact?.kind === 'html') return false
  const brief = [draft.title, ...(draft.steps ?? [])].join(' ')
  return /\b(attachments?|files?)\b/i.test(brief) &&
    /\b(attach\w*|uploads?|select|added|add)\b/i.test(brief) &&
    /\b(new idea|submitted idea|submit\w* (?:an |the )?idea|idea form)\b/i.test(brief)
}

export default function AttachmentPrototype({ digest }: { digest: string }) {
  const inputId = useId()
  const storageKey = 'forgegentic.prototype.attachments.' + digest
  const [saved, setSaved] = useState<SampleIdea | undefined>(() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') ?? undefined }
    catch { return undefined }
  })
  const [title, setTitle] = useState('Example idea')
  const [brief, setBrief] = useState('Use supporting files to clarify this idea.')
  const [files, setFiles] = useState<Attachment[]>([])
  const [error, setError] = useState('')
  const [discovery, setDiscovery] = useState(false)

  function save(event: FormEvent) {
    event.preventDefault()
    if (!title.trim() || !brief.trim()) return
    const idea = { title: title.trim(), brief: brief.trim(), files }
    try { sessionStorage.setItem(storageKey, JSON.stringify(idea)) }
    catch { setError('The browser could not save the preview. Try again.'); return }
    setSaved(idea)
    setError('')
  }

  return <section className="wp-panel" aria-label="Interactive attachment preview">
    <div className="wp-panel-head"><h2><Paperclip size={17} aria-hidden="true" /> Idea attachments</h2></div>
    <div className="wp-content studio-stage-section">
      <p>Try the attachment flow with sample files. The preview keeps file names and sizes in this browser tab and sends no files to the server.</p>
      {saved ? <>
        <h3>{saved.title}</h3>
        <p>{saved.brief}</p>
        <p role="status">{saved.files.length} {saved.files.length === 1 ? 'attachment' : 'attachments'} saved in the preview.</p>
        {saved.files.length > 0 && <ul aria-label="Saved attachments">{saved.files.map((file, index) => <li key={index}>{file.name}</li>)}</ul>}
        {discovery && <p>Discovery preview uses this title, brief, and {saved.files.length} attachment {saved.files.length === 1 ? 'reference' : 'references'}.</p>}
        <div className="actions">
          <button type="button" className="button primary" disabled={discovery} onClick={() => setDiscovery(true)}>Preview discovery</button>
          <button type="button" className="button" onClick={() => {
            setTitle(saved.title)
            setBrief(saved.brief)
            setFiles(saved.files)
            setDiscovery(false)
            setSaved(undefined)
            sessionStorage.removeItem(storageKey)
          }}>Edit sample idea</button>
        </div>
      </> : <form className="studio-form" onSubmit={save}>
        <label>Idea title<input required maxLength={160} value={title} onChange={event => setTitle(event.target.value)} /></label>
        <label>Idea brief<textarea required maxLength={4000} rows={2} value={brief} onChange={event => setBrief(event.target.value)} /></label>
        <label htmlFor={inputId}>Add attachments <small>Optional. Select multiple files at once.</small></label>
        <input id={inputId} type="file" multiple onChange={event => {
          const next = [...files]
          const rejected: string[] = []
          for (const file of Array.from(event.currentTarget.files ?? [])) {
            if (!file.size) rejected.push(file.name + ' is empty. Choose a file with content.')
            else if (next.some(item => item.name === file.name && item.size === file.size && item.modified === file.lastModified)) {
              rejected.push(file.name + ' is already selected.')
            } else next.push({ name: file.name, size: file.size, modified: file.lastModified })
          }
          event.currentTarget.value = ''
          setFiles(next)
          setError(rejected.join(' '))
        }} />
        {files.length > 0 && <ul className="attachment-preview-files" aria-label="Selected attachments">{files.map((file, index) =>
          <li key={index}><span>{file.name} <small>{file.size.toLocaleString()} bytes</small></span>
            <button type="button" className="button" aria-label={'Remove ' + file.name} onClick={() => setFiles(files.filter((_, position) => position !== index))}>
              <X size={15} aria-hidden="true" /> Remove
            </button>
          </li>)}</ul>}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button className="button primary" disabled={!title.trim() || !brief.trim()}>Save sample idea</button></div>
      </form>}
    </div>
  </section>
}
