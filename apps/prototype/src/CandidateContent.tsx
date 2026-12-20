import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'

export type ContentKind = 'diff' | 'markdown' | 'verification'
export type ReviewContent = { text?: string; truncated?: boolean; message?: string }
export type LoadContent = (kind: ContentKind, path: string | undefined, signal: AbortSignal) => Promise<ReviewContent | undefined>

export function CandidateContent({ load, kind, path, children }: {
  load: LoadContent; kind: ContentKind; path?: string; children?: (text: string) => ReactNode
}) {
  const [result, setResult] = useState<ReviewContent>()
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  const fetchContent = useEffectEvent(load)
  useEffect(() => {
    const controller = new AbortController()
    void fetchContent(kind, path, controller.signal).then(content => {
      if (controller.signal.aborted) return
      if (content) setResult(content)
      else setFailed(true)
    })
    return () => controller.abort()
  }, [kind, path, retry])

  if (failed) return <p role="status">Couldn’t load this content. <button className="button" onClick={() => {
    setFailed(false)
    setRetry(value => value + 1)
  }}>Retry</button></p>
  if (!result) return <p role="status">Loading…</p>
  return <>
    {result.truncated && <p role="status">Showing part of the output. The full content exceeds the display limit.</p>}
    {result.text ? children ? children(result.text) : <pre className="studio-run-output">{result.text}</pre>
      : <p>{result.message ?? 'No content to display.'}</p>}
  </>
}

export function CandidateDisclosure({ label, load, kind, path }: {
  label: ReactNode; load: LoadContent; kind: ContentKind; path?: string
}) {
  const [open, setOpen] = useState(false)
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{label}</summary>
    {open && <CandidateContent load={load} kind={kind} path={path} />}
  </details>
}
