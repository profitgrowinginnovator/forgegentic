import ExtensionDecision from './ExtensionDecision'
import { useState } from 'react'

type Profile = {status:'inspected'; pin:string; extensions: Array<{
  name:string; contract:string; sha256:string; signer:string; grants:string[]; expires:number
}>}

export default function ExtensionProfile({ repository }: { repository:string }) {
  const [authority,setAuthority] = useState('')
  const [profile, setProfile] = useState<Profile>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function inspect() {
    setAuthority('')
    setProfile(undefined)
    setMessage('')
    setBusy(true)
    try {
      const owner = await fetch('/api/v1/extension-owner', {
        headers: { 'X-Forgegentic-Workspace': encodeURIComponent(repository) }, cache: 'no-store'
      })
      const grant = owner.ok ? await owner.json() : {status:'blocked'}
      setAuthority(grant.status === 'disabled' ? 'Disabled by owner' : grant.status === 'unapproved' ? 'No owner approval' : 'Authorization unverified')
      const response = await fetch('/api/v1/extensions', {
        headers: { 'X-Forgegentic-Workspace': encodeURIComponent(repository) }, cache: 'no-store'
      })
      if (!response.ok) throw new Error()
      const data = await response.json()
      if (data.status === 'unconfigured') setMessage('No operator profile is installed for this checkout.')
      else if (data.status === 'inspected' && Array.isArray(data.extensions)) {
        setProfile(data)
        if (grant.status === 'enabled' && grant.deployment_sha256 === data.pin) {
          setAuthority('Enabled by owner · ' + grant.profile_sha256)
        }
      }
      else throw new Error()
    } catch {
      setMessage('Profile unavailable. Check the deployment pin, release signatures and component files with the operator.')
    } finally { setBusy(false) }
  }
  if (!repository.startsWith('/')) return null
  return <section className="wp-panel" aria-label="Local extension profile">
    <div className="wp-panel-head"><h2>Local extensions</h2>
      <button className="wp-button" disabled={busy} onClick={inspect}>{busy ? 'Checking…' : 'Inspect profile'}</button>
    </div>
    <div className="wp-content extension-content">
    <p>Inspection checks signatures and file hashes. Changing access requires a signed owner decision.</p>
    {authority && <p style={{overflowWrap:'anywhere'}}>{authority}</p>}
    {message && <p role="status">{message}</p>}
    {profile && <div style={{overflowWrap:'anywhere'}}>
      <p>Deployment SHA-256 <code>{profile.pin}</code></p>
      {profile.extensions.map(item => <details key={item.name}>
        <summary>{item.name} · {item.contract}</summary>
        <p>Component SHA-256 <code>{item.sha256}</code></p>
        <p>Signer SHA-256 (SPKI) <code>{item.signer}</code></p>
        <p>Signed permission ceiling <code>{item.grants.join(', ') || 'None'}</code></p>
        <p>Expires {new Date(item.expires).toUTCString()}</p>
      </details>)}
    </div>}
    <ExtensionDecision repository={repository} refresh={inspect} />
    </div>
  </section>
}
