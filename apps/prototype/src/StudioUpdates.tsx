import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import './studio-updates.css'

type Info = {
  version?: string; running?: string; installed?: string; latest?: string; target?: string
  engine?: string; mode?: string; channel?: string; updateRoot?: string; next?: string
  available?: boolean; source?: string; notes?: string; restartOnly?: boolean; jobs?: string[]; continuing?: string[]
  progress?: string; error?: string; approval?: string; busy?: boolean; blocked?: string; outcome?: string
}

async function request(action?: string, approval?: string): Promise<Info> {
  const response = await fetch('/api/v1/studio-update', {
    cache: 'no-store', signal: AbortSignal.timeout(action ? 90000 : 5000),
    ...(action && { method: 'POST', headers: { 'Content-Type': 'application/json',
      'X-Studio-Update': action, 'X-Studio-Approval': approval ?? '' } }),
  })
  if (response.status === 404 || !response.headers.get('content-type')?.includes('application/json')) {
    return { mode: 'Source checkout or hosted Studio', blocked: 'Updates require a local installed Studio. Update a checkout through its maintainer.' }
  }
  return response.json()
}

export default function StudioUpdates() {
  const dialog = useRef<HTMLDialogElement>(null)
  const [info, setInfo] = useState<Info>({})
  const [message, setMessage] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [checking, setChecking] = useState(false)
  const [watch, setWatch] = useState('')
  const [success, setSuccess] = useState(false)
  const generation = useRef(0)
  const submitting = useRef(false)

  useEffect(() => {
    const id = generation.current
    void request().then(data => {
      if (id !== generation.current) return
      setInfo(data)
      if (data.error) setMessage(data.error)
      if (data.busy) setWatch('pending')
    }).catch(() => setMessage('Studio is unreachable. Retry the check.'))
  }, [])

  async function check() {
    const id = ++generation.current
    setChecking(true)
    setSuccess(false)
    setWaiting(false)
    setInfo(old => ({ ...old, approval: undefined, jobs: [] }))
    setMessage('Checking…')
    try {
      const data = await request('check')
      if (id !== generation.current) return
      setInfo(old => data.error ? { ...old, approval: undefined } : data)
      setMessage(data.error || data.blocked || (data.busy ? 'Update in progress' : data.available ? 'Update available' : 'Up to date'))
    } catch { setMessage('Offline or unavailable. Check your connection and try again.') }
    finally { setChecking(false) }
  }

  useEffect(() => {
    if (!waiting && !watch) return
    let cancelled = false
    let polling = false
    const deadline = Date.now() + 900000
    const timer = setInterval(async () => {
      if (polling) return
      polling = true
      try {
        if (watch && Date.now() > deadline) {
          setMessage('Restart unconfirmed. Inspect local-upgrades/update.json before relaunching Studio.')
          setWatch('')
          submitting.current = false
          return
        }
        const data = await request(waiting ? 'jobs' : undefined)
        if (cancelled) return
        if (waiting) {
          if (data.jobs?.length === 0) {
            setWaiting(false)
            dialog.current?.showModal()
            await check()
          }
        } else if (data.busy || ['checking','rolling-back','restarting'].includes(data.outcome ?? '')) {
          setMessage(data.progress || (data.outcome === 'rolling-back' ? 'Restoring previous release…' : 'Verifying release and reconnecting…'))
        } else {
          const ok = data.outcome === 'implemented' && data.running === data.version && (watch === 'pending' || watch === data.version)
          setInfo(old => ok ? data : { ...old, ...data, approval: undefined })
          setMessage(ok ? 'Restart verified. Studio and your workspace are ready.' : data.error || 'Restart unconfirmed. Check the installation.')
          setSuccess(ok)
          submitting.current = false
          setWatch('')
          dialog.current?.showModal()
        }
      } catch { if (!cancelled) setMessage('Waiting for Studio to reconnect…') }
      finally { polling = false }
    }, waiting ? 10000 : 1500)
    return () => { cancelled = true; clearInterval(timer) }
  }, [waiting, watch])

  async function approve() {
    if (submitting.current || !info.approval || !info.next) return
    submitting.current = true
    setMessage('Rechecking approval and staging the release…')
    setWatch(info.next)
    try {
      const result = await request('approve', info.approval)
      if (result.error) {
        setMessage(result.error)
        setWatch('')
        submitting.current = false
      }
    } catch { setMessage('Reconnecting to Studio…') }
  }

  return <div className="studio-updates">
    <button type="button" aria-label="Check for updates" title="Check for updates"
      onClick={() => { dialog.current?.showModal(); if (!watch && !checking) void check() }}>
      {info.version ? 'v' + info.version : 'Version unknown'}{info.installed && info.version !== info.installed ? ' · disk ' + info.installed : ''} <RefreshCw size={15} />
    </button>
    {waiting && <span role="status">Deferred</span>}
    <dialog ref={dialog} aria-label="Forgegentic updates">
      <h2>Forgegentic updates</h2>
      <p role="status">{message}</p>
      <p>{info.mode} · {info.target ?? 'Unknown platform'} · {info.channel ?? 'Unknown channel'}</p>
      <dl>{Object.entries({ 'Running Studio': info.version, 'Running engine': info.running, 'Installed on disk': info.installed,
        'Latest compatible': info.latest, 'Executable': info.engine, 'Update directory': info.updateRoot }).map(([label,value]) =>
          <div key={label}><dt>{label}</dt><dd>{value ?? 'Unknown'}</dd></div>)}</dl>
      {info.source && <p>crates.io · <a href={info.source} target="_blank" rel="noreferrer">GitHub release {info.next}</a></p>}
      {info.notes && <details><summary>Release notes</summary><pre>{info.notes}</pre></details>}
      {!!info.continuing?.length && <><p>These jobs will continue on their original engine during the restart.</p><ul>{info.continuing.map((job,i) => <li key={i}>{job}</li>)}</ul></>}
      {!!info.jobs?.length && <><p>Wait for active work to finish</p><ul>{info.jobs.map((job,i) => <li key={i}>{job}</li>)}</ul></>}
      {info.approval && !watch && !checking && <p>Save open edits before restarting into {info.next}.</p>}
      <footer>
        <button onClick={() => { setWaiting(false); dialog.current?.close() }}>{watch || success ? 'Close' : 'Cancel'}</button>
        {!!info.jobs?.length && !checking && <button onClick={() => { setWaiting(true); dialog.current?.close() }}>Defer</button>}
        {info.approval && !checking && !watch && <button onClick={approve}>{info.restartOnly ? 'Restart to update' : 'Update and restart'}</button>}
        {success && <button onClick={() => location.reload()}>Reload updated interface</button>}
      </footer>
    </dialog>
  </div>
}
