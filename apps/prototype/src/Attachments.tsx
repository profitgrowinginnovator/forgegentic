import { useRef, useState } from 'react'
import { Paperclip, UploadCloud, X } from 'lucide-react'

export function Attachments({
  files,
  change,
  previous = [],
}: {
  files: File[]
  change?: (next: File[]) => void
  previous?: File[]
}) {
  const picker = useRef<HTMLInputElement>(null)
  const [dragging, drag] = useState(false)
  const [notice, notify] = useState('')
  function add(batch: FileList) {
    const next = files.slice()
    let skipped = 0
    for (const file of Array.from(batch)) {
      if (
        [...previous, ...next].some(
          (f) => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified,
        )
      ) {
        skipped++
      } else next.push(file)
    }
    change?.(next)
    notify(skipped ? 'Already attached · ' + skipped + ' skipped' : '')
  }
  return (
    <div className="uploads">
      {previous.length > 0 && (
        <details>
          <summary>{previous.length} earlier files retained</summary>
          <Attachments files={previous} />
        </details>
      )}
      {change && (
        <>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            aria-label="Idea files"
            onChange={(e) => {
              if (e.target.files) add(e.target.files)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            className={'drop-area' + (dragging ? ' dragging' : '')}
            onClick={() => picker.current?.click()}
            onDragOver={(e) => {
              e.preventDefault()
              drag(true)
            }}
            onDragLeave={() => drag(false)}
            onDrop={(e) => {
              e.preventDefault()
              drag(false)
              add(e.dataTransfer.files)
            }}
          >
            <UploadCloud />
            <span>
              <b>Add files</b> or drop multiple files here
            </span>
          </button>
          <small>Originals stay in local Studio. File names may appear in workspace history.</small>
        </>
      )}
      <div aria-live="polite">{notice}</div>
      {files.length > 0 && (
        <ul>
          {files.map((file, i) => (
            <li key={i}>
              <Paperclip />
              <span>{file.name}</span>
              <small>{file.size < 1024 ? file.size + ' B' : (file.size / 1024).toFixed(1) + ' KB'}</small>
              {change && (
                <button
                  type="button"
                  aria-label={'Remove ' + file.name}
                  onClick={() => {
                    notify('')
                    change(files.filter((_, j) => j !== i))
                  }}
                >
                  <X />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function FilePicker({
  files,
  setFiles,
  busy,
}: {
  files: File[]
  setFiles: (files: File[]) => void
  busy: boolean
}) {
  return (
    <fieldset className="studio-files" disabled={busy}>
      <legend>Supporting files</legend>
      <Attachments files={files} change={setFiles} />
    </fieldset>
  )
}

export function encodeFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',').at(-1)!)
    reader.onerror = reader.onabort = () => reject(Error(file.name + ' could not be read.'))
    reader.readAsDataURL(file)
  })
}
export async function uploads(files: File[]) {
  return files.length
    ? Promise.all(files.map(async (file) => ({ name: file.name, data: await encodeFile(file) })))
    : undefined
}
