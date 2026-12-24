import { useEffect, useState } from 'react'
import type { Prototype } from './studio-types'

// Place restrictions before every byte supplied by the prototype author.
// The frame has an opaque origin, no forms, popups, downloads or parent navigation.
const isolation = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'; object-src 'none'"><meta name="referrer" content="no-referrer">`

export default function DesignViewer({ draft, ideaId, onReady }: {
  draft: Prototype; ideaId: string; onReady?: (digest: string) => void
}) {
  const [mobile, setMobile] = useState(false)
  const [reset, setReset] = useState(0)
  const [html, setHtml] = useState('')
  const [error, setError] = useState('')
  const design = draft.design!
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/v1/studio', {
      signal: controller.signal, method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'read-design', ideaId, digest: draft.digest }),
    }).then(async response => {
      if (!response.ok) throw Error()
      const data = await response.json()
      if (!data.html || typeof data.html !== 'string') throw Error()
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data.html))
      if (Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2,'0')).join('') !== design.sha256) throw Error()
      if (!controller.signal.aborted) setHtml(data.html)
    }).catch(() => {
      if (!controller.signal.aborted) setError('This design is missing or changed. Reopen it on the original Studio installation or repeat discovery.')
    })
    return () => controller.abort()
  }, [ideaId, draft.digest, design.sha256])
  return <section aria-label="Visual design" style={{minWidth:0}}>
    <div className="actions">
      <small style={{flex:1, overflowWrap:'anywhere'}}>{design.kind === 'supplied' ? 'Supplied prototype · ' + design.name : 'Generated design'} · Sample data only</small>
      <button type="button" className="wp-button" aria-pressed={!mobile} onClick={() => setMobile(false)}>Desktop</button>
      <button type="button" className="wp-button" aria-pressed={mobile} onClick={() => setMobile(true)}>Mobile</button>
      <button type="button" className="wp-button" onClick={() => setReset(n => n + 1)}>Reset</button>
    </div>
    {error ? <p role="alert">{error}</p> : !html ? <p role="status">Opening design…</p> :
      <div style={{overflow:'auto', marginTop:12}}>
        <iframe key={reset} sandbox="allow-scripts" referrerPolicy="no-referrer" title="Interactive design"
          allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
          style={{display:'block',width:mobile?'390px':'100%',minWidth:mobile?0:1100,maxWidth:mobile?'100%':'none',
            border:'1px solid #cddbd4',borderRadius:12,height:'75vh',margin:'auto',background:'white'}}
          srcDoc={isolation + html} onLoad={() => onReady?.(draft.digest)} />
      </div>}
  </section>
}
