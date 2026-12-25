import { useState } from 'react'

export default function ExtensionDecision({repository, refresh}: {repository:string; refresh:()=>void}) {
  const [decision, setDecision] = useState<File>()
  const [signature, setSignature] = useState<File>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit() {
    if (!decision || !signature) return
    setBusy(true)
    setMessage('')
    try {
      if (decision.size > 1048576 || signature.size > 8192) throw new Error()
      const signed = await signature.text()
      if (!signed.startsWith('-----BEGIN SSH SIGNATURE-----')) throw new Error()
      const raw = await decision.text()
      if (JSON.parse(raw).schema !== 'forgegentic-extension-v1') throw new Error()
      const response = await fetch('/api/v1/extension-owner', {
        method:'POST', headers:{'Content-Type':'application/json','X-Forgegentic-Workspace':encodeURIComponent(repository)},
        body:JSON.stringify({decision:raw, signature:signed})
      })
      if (!response.ok) throw new Error()
      const result = await response.json()
      setMessage(result.enabled ? 'Owner decision applied. Profile enabled.' : 'Owner decision applied. Profile disabled.')
    } catch {
      setMessage('Could not confirm the decision. Inspect the current profile before retrying the same signed files.')
    } finally { setBusy(false); refresh() }
  }
  return <details>
    <summary>Apply a signed owner decision</summary>
    <p>Ask the operator for an extension-request file and its detached owner signature. Keep private keys outside Studio.
      Enabling or disabling applies to the entire pinned reviewer graph. Existing plans require a fresh review after a change.</p>
    <p><label>Owner request <input type="file" accept=".json" disabled={busy}
      onChange={e=>{setDecision(e.target.files?.[0]);setMessage('')}} /></label></p>
    <p><label>Detached signature <input type="file" accept=".sig" disabled={busy}
      onChange={e=>{setSignature(e.target.files?.[0]);setMessage('')}} /></label></p>
    <button className="wp-button" disabled={busy || !decision || !signature} onClick={submit}>Apply signed decision</button>
    {message && <p role="status">{message}</p>}
  </details>
}
