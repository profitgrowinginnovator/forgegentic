import { useState } from 'react'
import {
  ArrowUp,
  ArrowDown,
  ArrowUpRight,
  ListOrdered,
  Inbox,
  CornerDownLeft,
  Play,
  Paperclip,
  LockKeyhole,
  Plus,
  GitBranch,
} from 'lucide-react'
import { FilePicker, uploads } from './Attachments'
import type { Idea, Mutation, Workspace } from './ProductStudio'
import './backlog.css'
type Props = {
  ideas: Idea[]
  product: Workspace
  busy: boolean
  mutate: Mutation
  open: (id: string) => void
}
export function inBacklog(t: Idea) {
  return !t.discovery && !t.prototype && t.lifecycle !== 'stopped'
}
export function done(t: Idea, product: Workspace) {
  return (
    t.localDeployment?.status === 'implemented' ||
    !!product.releases?.some(
      (r) => r.id === product.environment?.current?.releaseId && r.ideaIds?.includes(t.id),
    )
  )
}
export function Backlog({ ideas, product, busy, mutate, open, newIdea }: Props & { newIdea: () => void }) {
  const waiting = ideas.filter(inBacklog)
  const ranked = (product.ideaQueue ?? []).flatMap((id) => waiting.filter((t) => t.id === id))
  const pool = waiting.filter((t) => !ranked.includes(t))
  const active = ideas.filter((t) => t.discovery?.status === 'running')
  function item(t: Idea, n: number) {
    const prerequisite = ideas.find((i) => i.id === t.afterId)
    const blocked = t.afterId && (!prerequisite || !done(prerequisite, product))
    const queued = ranked.includes(t)
    const plan = (patch: Record<string, string>) =>
      mutate({ action: 'plan-idea', productId: product.id, ideaId: t.id, ...patch })
    return (
      <div className="queue-row" key={t.id}>
        {queued ? (
          <span className="rank">{n + 1}</span>
        ) : (
          <span className="rank unranked">
            <Inbox />
          </span>
        )}
        <button className="queue-name" onClick={() => open(t.id)}>
          {t.title}
          <small>
            {blocked ? (
              <>
                <LockKeyhole />
                {t.schedule?.waiting ? 'Scheduled after' : 'Waiting for'} {prerequisite?.title}
              </>
            ) : t.parentId ? (
              'Follow-up · ' + ideas.find((i) => i.id === t.parentId)?.title
            ) : (
              'Workspace idea'
            )}{' '}
            {!!t.files?.length && (
              <>
                <Paperclip />
                {t.files.length}
              </>
            )}
          </small>
        </button>
        <select
          disabled={busy}
          aria-label={'Priority for ' + t.title}
          className={'importance ' + (t.priority ?? 'Normal')}
          value={t.priority ?? 'Normal'}
          onChange={(e) => void plan({ priority: e.target.value })}
        >
          {['High', 'Normal', 'Low'].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <div className="queue-tools">
          {queued ? (
            <>
              <button
                disabled={busy || !n}
                aria-label={'Move up ' + t.title}
                title="Move up"
                onClick={() => void plan({ move: 'up' })}
              >
                <ArrowUp />
              </button>
              <button
                disabled={busy || n === ranked.length - 1}
                aria-label={'Move down ' + t.title}
                title="Move down"
                onClick={() => void plan({ move: 'down' })}
              >
                <ArrowDown />
              </button>
              <button
                disabled={busy}
                aria-label={'Return to backlog ' + t.title}
                title="Return to backlog"
                onClick={() => void plan({ move: 'remove' })}
              >
                <CornerDownLeft />
              </button>
              <button
                className="wp-button"
                disabled={busy || !!blocked || !!t.pendingFiles}
                onClick={async () => {
                  if (await mutate({ action: 'discover', ideaId: t.id })) open(t.id)
                }}
              >
                <Play />
                {blocked ? 'Waiting' : 'Start'}
              </button>
            </>
          ) : (
            <button disabled={busy} className="wp-button" onClick={() => void plan({ move: 'add' })}>
              <ArrowUpRight />
              Prioritise
            </button>
          )}
        </div>
      </div>
    )
  }
  return (
    <div className="studio-planning">
      <section className="wp-panel board">
        <div className="board-title">
          <div>
            <h1>Idea backlog</h1>
            <p>Rank ideas in the order you want to start them. Priority labels show urgency.</p>
          </div>
          <button className="wp-button primary" onClick={newIdea}>
            <Plus />
            New backlog idea
          </button>
        </div>
        <div className="group-title">
          <ListOrdered />
          <h2>Prioritised</h2>
          <span>{ranked.length}</span>
          <small>Move ideas up or down to set the order</small>
        </div>
        {ranked.map(item)}
        {!ranked.length && <p className="none">Prioritise an idea below to put it first.</p>}
        <div className="group-title">
          <Inbox />
          <h2>Backlog</h2>
          <span>{pool.length}</span>
        </div>
        {pool.map(item)}
        {!pool.length && <p className="none">No unranked ideas.</p>}
        {active.length > 0 && (
          <>
            <div className="group-title">
              <Play />
              <h2>In discovery</h2>
              <span>{active.length}</span>
            </div>
            {active.map((t) => (
              <button className="wp-row" key={t.id} onClick={() => open(t.id)}>
                {t.title}
                <ArrowUpRight />
              </button>
            ))}
          </>
        )}
      </section>
    </div>
  )
}

export function Evolve({ idea, ideas, open, product, busy, mutate }: Props & { idea: Idea }) {
  const children = ideas.filter((t) => t.parentId === idea.id)
  const [files, attach] = useState<File[]>([]),
    [error, message] = useState(''),
    [reading, read] = useState(false)
  const [hidden, hide] = useState<number[]>([])
  const suggestions = [
    ...(idea.discovery?.result?.assumptions ?? []).map((a, i) => ({
      title: 'Validate assumption ' + (i + 1) + ' for ' + idea.title,
      why: a,
      criteria: 'Record evidence for the assumption and the impact if it fails.',
    })),
    ...(idea.prototype?.acceptance ?? []).map((a, i) => ({
      title: 'Monitor acceptance criterion ' + (i + 1) + ' for ' + idea.title,
      why: a,
      criteria: 'Repeat this check after releases and report any regression.',
    })),
    ...(idea.files?.length
      ? [
          {
            title: 'Audit source revisions for ' + idea.title,
            why: idea.files.join(', '),
            criteria: 'Report missing files and changed versions against the approved manifest.',
          },
        ]
      : []),
  ].slice(0, 8)
  const [title, setTitle] = useState(''),
    [why, describe] = useState(''),
    [criteria, accept] = useState(''),
    [priority, setPriority] = useState('Normal'),
    [afterId, after] = useState('')
  const blocked = !!afterId && !ideas.some((t) => t.id === afterId && done(t, product))
  async function create(start: boolean) {
    read(true)
    message('')
    try {
      const result = await mutate({
        action: 'submit-idea',
        productId: product.id,
        title,
        description: why.trim() + '\n\nAcceptance criteria\n' + criteria.trim(),
        files: await uploads(files),
        priority,
        parentId: idea.id,
        parentDigest: idea.prototype?.digest,
        afterId,
        schedule: start && blocked,
      })
      if (!result?.submittedId) return
      setTitle('')
      describe('')
      accept('')
      attach([])
      after('')
      if (start && !blocked) {
        await mutate({ action: 'discover', ideaId: result.submittedId })
        open(result.submittedId)
      }
    } catch (e) {
      message(String(e))
    } finally {
      read(false)
    }
  }
  const disabled = busy || reading || !title.trim() || !why.trim() || !criteria.trim()
  return (
    <div className="idea-evolve">
      <section>
        <h3>Follow-up ideas</h3>
        <p>Based on this revision’s assumptions, checks and source list.</p>
        {suggestions.map((s, i) =>
          hidden.includes(i) ? null : (
            <div key={i} style={{ display: 'flex', alignItems: 'center' }}>
              <button
                className="wp-row"
                disabled={reading || busy}
                onClick={() => {
                  setTitle(s.title.slice(0, 160))
                  describe(s.why.slice(0, 2500))
                  accept(s.criteria)
                }}
              >
                <span>
                  {s.title}
                  <small>{s.why.slice(0, 120)}</small>
                </span>
                <ArrowUpRight size={16} />
              </button>
              <button
                className="wp-button"
                aria-label={'Dismiss ' + s.title}
                onClick={() => hide([...hidden, i])}
              >
                Dismiss
              </button>
            </div>
          ),
        )}
        {hidden.length > 0 && (
          <button className="wp-button" onClick={() => hide([])}>
            Restore dismissed ({hidden.length})
          </button>
        )}
        <h4>Linked ideas · {children.length}</h4>
        {children.map((t) => (
          <button key={t.id} className="wp-row" onClick={() => open(t.id)}>
            <GitBranch size={16} />
            {t.title} · {t.schedule?.waiting ? 'Scheduled' : inBacklog(t) ? 'Backlog' : t.discovery?.status}
          </button>
        ))}
      </section>
      <section className="studio-form">
        <h3>Create a follow-up</h3>
        <label>
          Idea title
          <input maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Why this matters
          <textarea maxLength={2500} value={why} onChange={(e) => describe(e.target.value)} />
        </label>
        <label>
          Acceptance criteria
          <textarea maxLength={1200} value={criteria} onChange={(e) => accept(e.target.value)} />
        </label>
        <label>
          Priority
          <select value={priority} onChange={(e) => setPriority(e.target.value)}>
            {['High', 'Normal', 'Low'].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label>
          Start after
          <select value={afterId} onChange={(e) => after(e.target.value)}>
            <option value="">No prerequisite</option>
            {ideas
              .filter((t) => t.id !== idea.id && t.lifecycle !== 'stopped')
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
          </select>
        </label>
        <FilePicker files={files} setFiles={attach} busy={busy || reading} />
        {blocked && <p>Scheduling starts discovery on this Studio once the prerequisite is implemented.</p>}
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button disabled={disabled} className="button" onClick={() => void create(false)}>
            Add to backlog
          </button>
          <button disabled={disabled} className="button primary" onClick={() => void create(true)}>
            {blocked ? 'Schedule' : 'Start discovery'}
          </button>
        </div>
      </section>
    </div>
  )
}
