import { useState } from 'react'

export type Verifier = {
  key: string
  base: string
  checks: string[]
  status?: string
  autoBuild?: boolean
  attempts?: number
}

export default function VerifierSettings({ productId, approved, busy, mutate }: {
  productId: string
  approved?: Verifier
  busy: boolean
  mutate: (action: Record<string, unknown>) => Promise<{ verifier?: Verifier } | undefined>
}) {
  const [proposal, setProposal] = useState<Verifier>()
  const [autoBuild, setAutoBuild] = useState(approved?.autoBuild ?? true)
  const [attempts, setAttempts] = useState(approved?.attempts ?? 2)
  const profile = proposal ?? approved
  return <section className="wp-panel" aria-label="Candidate verification">
    <div className="wp-panel-head">
      <h2>Candidate verification</h2>
      {approved && <span>Profile approved</span>}
      <button type="button" className="button" disabled={busy} onClick={async () => {
        const result = await mutate({ action: 'verifier-suggest', productId })
        setProposal(result?.verifier)
      }}>{approved ? 'Check for an updated profile' : 'Detect verification checks'}</button>
    </div>
    <div className="wp-content studio-stage-section">
      {!profile && <p>Detect the supported checks on the GitHub default branch, then review them before enabling builds.</p>}
      {profile && <>
        <p>Checks from <code>{profile.base}</code> run in isolation against the candidate.</p>
        <ul>{profile.checks.map(check => <li key={check}><code>{check}</code></li>)}</ul>
      </>}
      {proposal && <div className="studio-form">
        <label><input type="checkbox" checked={autoBuild} onChange={event => setAutoBuild(event.target.checked)} /> Build automatically after prototype and scope approval</label>
        <label>Maximum attempts<select value={attempts} onChange={event => setAttempts(Number(event.target.value))}>
          <option value={1}>1 attempt</option><option value={2}>2 attempts</option><option value={3}>3 attempts</option>
        </select></label>
        <p>Approval prepares locked dependencies in Docker. Candidate checks run offline. Publishing a draft PR requires separate approval of the tested commit.</p>
        <button type="button" className="button primary" disabled={busy} onClick={async () => {
          const result = await mutate({ action: 'verifier-approve', productId, key: proposal.key, autoBuild, attempts })
          if (result?.verifier) setProposal(undefined)
        }}>{busy ? 'Preparing verification…' : 'Approve verification profile'}</button>
      </div>}
    </div>
  </section>
}
