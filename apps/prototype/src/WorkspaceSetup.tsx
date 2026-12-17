import { useState } from 'react'
import { ArrowRight, Check, FolderGit2, GitBranch, GitFork, Plus, Terminal } from 'lucide-react'
import { workspaceUrl } from './studio-navigation'

type SetupResult = { selectedProductId?: string }
type Provider = 'github' | 'codex'
type Props = { github: boolean; codex: boolean; busy: boolean; refresh: () => void; submit: (action: Record<string, unknown>) => Promise<SetupResult | undefined>;
  signIns?: Partial<Record<Provider, { status: string; code?: string }>> }
import './workspace-setup.css'

function githubRepository(input: string) {
  const slug = input.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, '').replace(/\.git$/i, '')
  return /^[a-z\d][a-z\d-]*\/[a-z\d_.-]+$/i.test(slug) && !/\/\.{1,2}$/.test(slug) ? slug : ''
}

export default function WorkspaceSetup({ github, codex, busy, refresh, submit, signIns }: Props) {
  const [mode, setMode] = useState<'connect' | 'create'>('connect')
  const [existing, setExisting] = useState('')
  const [owner, setOwner] = useState('')
  const [name, setName] = useState('')
  const [visibility, setVisibility] = useState('private')
  const [storage, setStorage] = useState('github')
  const [login, setLogin] = useState<'github' | 'codex'>()
  const [edited, setEdited] = useState(false)
  const session = login && signIns?.[login]
  async function signIn(provider: Provider) {
    setLogin(provider)
    await submit({ action: 'connect-account', provider })
  }
  const repository = githubRepository(mode === 'connect' ? existing : `${owner.trim()}/${name.trim()}`)
  const filled = mode === 'connect' ? Boolean(existing.trim()) : Boolean(owner.trim() && name.trim())
  const invalid = edited && filled && !repository
  const missing = !github && !codex ? 'Connect GitHub and Codex to continue.' :
    !github ? 'Connect GitHub to continue.' : !codex ? 'Connect Codex to continue.' :
    !repository ? 'Enter a GitHub repository to continue.' : ''
  const action = mode === 'create' ? 'Create repository and workspace' : 'Connect workspace'
  return <section className="setup-page" aria-label="GitHub workspace setup">
    <form className="setup-form" onSubmit={async event => {
      event.preventDefault()
      if (!repository || !github || !codex || busy) return
      const result = await submit({ action: 'github-workspace', repository, visibility, storage, mode })
      if (result?.selectedProductId) location.assign(workspaceUrl(result.selectedProductId))
    }}>
      <div className="setup-grid">
        <section className="wp-panel setup-body" aria-labelledby="setup-repo">
          <h2 id="setup-repo">Repository</h2>
          <div className="setup-options" role="group" aria-label="Repository setup">
            <button type="button" aria-pressed={mode === 'connect'} onClick={() => { setMode('connect'); setEdited(false) }}>
              <FolderGit2 size={20} aria-hidden="true" /><span><strong>Connect existing repository</strong><small>Use a repository already on GitHub.</small></span>
            </button>
            <button type="button" aria-pressed={mode === 'create'} onClick={() => { setMode('create'); setEdited(false) }}>
              <Plus size={20} aria-hidden="true" /><span><strong>Create new repository</strong><small>Start a repository and workspace together.</small></span>
            </button>
          </div>
          <div className="studio-form setup-fields" onBlur={() => setEdited(true)}>
            {mode === 'connect'
              ? <label>Repository URL or name<input placeholder="https://github.com/OWNER/REPO" value={existing}
                onChange={event => { setExisting(event.target.value) }} aria-invalid={invalid} /></label>
              : <div className="setup-fields-row">
                <label>GitHub owner<input placeholder="Owner or organization" value={owner} onChange={event => setOwner(event.target.value)} aria-invalid={invalid} /></label>
                <label>Repository name<input placeholder="my-project" value={name} onChange={event => setName(event.target.value)} aria-invalid={invalid} /></label>
                <label>Visibility<select value={visibility} onChange={event => setVisibility(event.target.value)}>
                  <option value="private">Private</option><option value="public">Public</option>
                </select></label>
              </div>}
            {invalid && <p className="error" role="alert">Enter a valid GitHub repository in OWNER/REPO format.</p>}
          </div>
          <div className="setup-history">
            <h2>Workspace history</h2>
            <label className="studio-form">Storage<select aria-label="Workspace history storage" value={storage} onChange={event => setStorage(event.target.value)}>
              <option value="github">GitHub · workspace repository</option><option value="local">On this device</option>
            </select></label>
            {storage === 'github' ? <p><GitBranch size={15} aria-hidden="true" /> <span><code>{repository ? repository + ' / forgegentic-state' : 'forgegentic-state'}</code><br />
              History follows the repository’s visibility.</span></p> : <p>History stays in Studio’s local state directory.</p>}
          </div>
        </section>
        <section className="wp-panel setup-body setup-access" aria-labelledby="setup-access">
          <h2 id="setup-access">Connections</h2>
          <div className="setup-account">
            <GitFork size={20} aria-hidden="true" /><div><strong>GitHub</strong><small>Repository access and draft PRs.</small></div>
            {github ? <span className="setup-connected"><Check size={15} /> Connected</span> :
              <button className="button" type="button" disabled={busy} onClick={() => void signIn('github')}>Connect GitHub</button>}
          </div>
          <div className="setup-account">
            <Terminal size={20} aria-hidden="true" /><div><strong>Codex</strong><small>Discovery and candidate builds.</small></div>
            {codex ? <span className="setup-connected"><Check size={15} /> Connected</span> :
              <button className="button" type="button" disabled={busy} onClick={() => void signIn('codex')}>Connect Codex</button>}
          </div>
          {login && !(login === 'github' ? github : codex) && <div className="setup-login">
            {session?.status === 'failed' ? <p>Sign-in could not start. Install {login === 'github' ? 'GitHub CLI' : 'Codex CLI'} and retry.</p> :
              <p>Complete sign-in with <a href={login === 'github' ? 'https://github.com/login/device' : 'https://auth.openai.com/codex/device'}
                target="_blank" rel="noreferrer">{login === 'github' ? 'GitHub' : 'Codex'}</a>.
                {session?.code && <> Enter <code>{session.code}</code> when prompted.</>}</p>}
            <button className="button" type="button" onClick={refresh}>Check connections</button>
          </div>}
        </section>
      </div>
      <div className="setup-footer"><p role="status">{missing}</p>
        <button className="button primary" disabled={Boolean(missing) || busy}>{busy ? 'Saving workspace…' : action}<ArrowRight size={16} /></button>
      </div>
    </form>
  </section>
}
