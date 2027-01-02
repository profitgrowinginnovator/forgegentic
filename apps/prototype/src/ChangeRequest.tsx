import { useEffect, useRef, useState } from 'react'
import { ArrowRight, MessageSquarePlus, X } from 'lucide-react'
import { FilePicker } from './Attachments'

export default function ChangeRequest({
  title,
  revision,
  existing = [],
  allowFiles = true,
  brief,
  context,
  busy,
  action,
  close,
  submit,
  error,
}: {
  title: string
  revision?: number
  existing?: string[]
  allowFiles?: boolean
  brief?: string
  context?: string
  busy: boolean
  action: string
  close: () => void
  submit: (note: string, files: File[], brief: string) => Promise<void>
  error?: string
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const [note, edit] = useState(''),
    [files, attach] = useState<File[]>([]),
    [description, describe] = useState(brief ?? '')
  const [reading, setReading] = useState(false),
    [failure, setFailure] = useState('')
  useEffect(() => {
    const dialog = modal.current!
    if (dialog.showModal) dialog.showModal()
    else dialog.open = true
    dialog.querySelector('textarea')?.focus()
    return () => dialog.close?.()
  }, [])
  const locked = busy || reading
  return (
    <div className="studio-planning">
      <dialog
        ref={modal}
        className="rework"
        aria-label={title}
        onCancel={(e) => {
          e.preventDefault()
          if (!locked) close()
        }}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            if (locked) return
            setReading(true)
            setFailure('')
            try {
              await submit(note.trim() || 'Review the updated source files.', files, description)
            } catch (e) {
              setFailure(e instanceof Error ? e.message : 'Could not submit changes.')
            } finally {
              setReading(false)
            }
          }}
        >
          <div className="dialog-head">
            <span>
              <MessageSquarePlus />
            </span>
            <div>
              <h2>{title}</h2>
              {revision && (
                <small>
                  Revision {revision} <ArrowRight /> Revision {revision + 1}
                </small>
              )}
            </div>
            <button type="button" disabled={locked} aria-label="Close" onClick={close}>
              <X />
            </button>
          </div>
          <div className="dialog-body">
            {context && <p>{context}</p>}
            <label>
              What should change?
              <textarea
                aria-label={title === 'Rework idea' ? 'Reason' : 'What should change?'}
                rows={3}
                maxLength={500}
                value={note}
                onChange={(e) => edit(e.target.value)}
                placeholder="Describe the change or add supporting files."
              />
            </label>
            {brief !== undefined && (
              <details>
                <summary>Edit idea brief</summary>
                <label>
                  Revised brief
                  <textarea
                    rows={4}
                    maxLength={4000}
                    value={description}
                    onChange={(e) => describe(e.target.value)}
                  />
                </label>
              </details>
            )}
            {!!existing.length && (
              <details>
                <summary>{existing.length} files retained</summary>
                <p>{existing.join(', ')}</p>
              </details>
            )}
            {allowFiles && <FilePicker files={files} setFiles={attach} busy={locked} />}
            {!!files.length && (
              <p>
                Matching names propose replacements. Review the new sources before discovery and prototype
                approval.
              </p>
            )}
            {(failure || error) && (
              <p role="alert" className="error">
                {failure || error}
              </p>
            )}
          </div>
          <div className="dialog-foot">
            <small>{!note.trim() && !files.length ? (allowFiles ? 'Add a note or files to continue.' : 'Describe the change to continue.') : ''}</small>
            <button type="button" disabled={locked} className="wp-link" onClick={close}>
              Cancel
            </button>
            <button
              className="wp-button primary"
              disabled={
                locked || (!note.trim() && !files.length) || (brief !== undefined && !description.trim())
              }
            >
              {files.length ? 'Save rework' : action}
            </button>
          </div>
        </form>
      </dialog>
    </div>
  )
}
