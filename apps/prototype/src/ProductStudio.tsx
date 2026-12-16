import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'

type DiscoveryResult = {
  requirements: string[]
  assumptions: string[]
  questions: string[]
  acceptance: string[]
}

type Idea = {
  id: string
  productId: string
  title: string
  description: string
  createdAt: string
  discovery?: { status: string; runId: string; result?: DiscoveryResult; error?: string }
  answers?: string[]
}

type Studio = {
  repository: string
  products: { id: string; name: string; repository: string; createdAt: string }[]
  ideas: Idea[]
}

type Action =
  | { action: 'register'; name: string }
  | { action: 'submit-idea'; productId: string; title: string; description: string }
  | { action: 'discover'; ideaId: string }
  | { action: 'answer'; ideaId: string; runId: string; answers: string[] }

const endpoint = '/api/v1/studio'
const activeStatuses = new Set(['pending', 'queued', 'running', 'active', 'in_progress'])
const resultSections: { key: keyof DiscoveryResult; label: string }[] = [
  { key: 'requirements', label: 'Requirements' },
  { key: 'assumptions', label: 'Assumptions' },
  { key: 'questions', label: 'Questions' },
  { key: 'acceptance', label: 'Acceptance criteria' },
]

function isActive(idea: Idea) {
  return idea.discovery !== undefined && activeStatuses.has(idea.discovery.status)
}

async function requireSuccess(response: Response) {
  if (response.ok) return
  const body = await response.json().catch(() => null)
  throw new Error(typeof body?.error === 'string' ? body.error : `Request failed (HTTP ${response.status}).`)
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Request failed.'
}

function ClarificationForm({ idea, questions, disabled, submit }: {
  idea: Idea
  questions: string[]
  disabled: boolean
  submit: (action: Action) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<Partial<Record<number, string>>>({})

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const answers = questions.map((_, index) => (draft[index] ?? idea.answers?.[index] ?? '').trim())
    if (answers.some(answer => !answer)) return
    if (await submit({ action: 'answer', ideaId: idea.id, runId: idea.discovery?.runId ?? '', answers })) setDraft({})
  }

  return <form onSubmit={save} aria-label={`Clarifications for ${idea.title}`}>
    <h3>Clarification answers</h3>
    {questions.map((question, index) => <label key={index}>
      {question}
      <textarea required disabled={disabled} value={draft[index] ?? idea.answers?.[index] ?? ''}
        onChange={event => {
          const value = event.target.value
          setDraft(previous => ({ ...previous, [index]: value }))
        }} />
    </label>)}
    <button className="button primary" disabled={disabled || questions.some((_, index) =>
      !(draft[index] ?? idea.answers?.[index] ?? '').trim())}>Save answers</button>
  </form>
}

export default function ProductStudio() {
  const [studio, setStudio] = useState<Studio>()
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [name, setName] = useState('')
  const [productId, setProductId] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const selectedProduct = studio?.products.find(product => product.id === productId) ?? studio?.products[0]

  useEffect(() => {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let poll = false

    async function load() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal })
        await requireSuccess(response)
        const data: Studio = await response.json()
        if (controller.signal.aborted) return
        setStudio(data)
        setLoadError('')
        poll = data.ideas.some(isActive)
      } catch (error) {
        if (controller.signal.aborted) return
        setLoadError(errorMessage(error))
        poll = true
      }
      if (poll) timer = setTimeout(load, 1500)
    }

    void load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [refresh])

  async function submit(action: Action) {
    if (busy) return false
    setBusy(true)
    setActionError('')
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action),
      })
      await requireSuccess(response)
      setRefresh(previous => previous + 1)
      return true
    } catch (error) {
      setActionError(errorMessage(error))
      return false
    } finally {
      setBusy(false)
    }
  }

  return <main className="studio-page">
    <div className="page-heading">
      <div><h1>Product studio</h1>{studio && <p>Repository {studio.repository}</p>}</div>
    </div>
    {loadError && <p className="error" role="alert">Could not load the studio. {loadError}</p>}
    {actionError && <p className="error" role="alert">{actionError}</p>}
    {!studio && !loadError && <p role="status">Loading studio…</p>}
    {studio && <>
      <section className="panel studio-panel" aria-label="Products">
        <h2 className="panel-heading">Products</h2>
        {studio.products.length > 0 && <ul>{studio.products.map(product => <li key={product.id}>
          <strong>{product.name}</strong> · {product.repository} · Registered <time dateTime={product.createdAt}>{product.createdAt}</time>
        </li>)}</ul>}
        <div className="gate-review">
          <form aria-label="Register product" onSubmit={async event => {
            event.preventDefault()
            if (name.trim() && await submit({ action: 'register', name: name.trim() })) setName('')
          }}>
            <label>Product name <input required disabled={busy} value={name} onChange={event => setName(event.target.value)} /></label>
            <button className="button primary" disabled={busy || !name.trim()}>Register product</button>
          </form>
        </div>
      </section>

      <section className="panel studio-panel" aria-label="Idea intake">
        <h2 className="panel-heading">Submit an idea</h2>
        {selectedProduct ? <div className="gate-review">
          <form aria-label="Submit an idea" onSubmit={async event => {
            event.preventDefault()
            if (!title.trim() || !description.trim()) return
            if (await submit({ action: 'submit-idea', productId: selectedProduct.id, title: title.trim(), description: description.trim() })) {
              setTitle('')
              setDescription('')
            }
          }}>
            <label>Product <select value={selectedProduct.id} disabled={busy} onChange={event => setProductId(event.target.value)}>
              {studio.products.map(product => <option key={product.id} value={product.id}>{product.name}</option>)}
            </select></label>
            <label>Idea title <input required value={title} disabled={busy} onChange={event => setTitle(event.target.value)} /></label>
            <label>Description <textarea required value={description} disabled={busy} onChange={event => setDescription(event.target.value)} /></label>
            <button className="button primary" disabled={busy || !title.trim() || !description.trim()}>Submit idea</button>
          </form>
        </div> : <p>Register a product to submit an idea.</p>}
      </section>

      <section className="panel studio-panel" aria-label="Recorded ideas">
        <h2 className="panel-heading">Recorded ideas</h2>
        {!studio.ideas.length && <p>No ideas recorded yet.</p>}
        {studio.ideas.map(idea => {
          const discovery = idea.discovery
          const result = discovery?.result
          return <article className="gate-review" key={idea.id}>
            <h3>{idea.title}</h3>
            <p>{studio.products.find(product => product.id === idea.productId)?.name ?? idea.productId}
              {' · Submitted '}<time dateTime={idea.createdAt}>{idea.createdAt}</time></p>
            <p>{idea.description}</p>
            {!!idea.answers?.length && <div>
              <h4>Recorded clarification answers</h4>
              <ol>{idea.answers.map((answer, index) => <li key={index}>
                {result?.questions[index] && <strong>{result.questions[index]} </strong>}{answer}
              </li>)}</ol>
            </div>}
            <div className="approval">
              <p role="status">Discovery status: {discovery?.status ?? 'Not started'}
                {discovery && <> · Run {discovery.runId}</>}</p>
              {discovery?.error && <p className="error" role="alert">{discovery.error}</p>}
              {!isActive(idea) && (!result || Boolean(idea.answers?.length)) && <button className="button" disabled={busy}
                onClick={() => void submit({ action: 'discover', ideaId: idea.id })}>
                {result ? 'Refine discovery' : discovery ? 'Retry discovery' : 'Discover'}<span> for {idea.title}</span>
              </button>}
            </div>
            {result && resultSections.map(({ key, label }) => <div key={key}>
              <h4>{label}</h4>
              {result[key].length > 0 ? <ul>{result[key].map((item, index) => <li key={index}>{item}</li>)}</ul> : <p>None recorded.</p>}
            </div>)}
            {discovery && result && result.questions.length > 0 && <ClarificationForm key={discovery.runId}
              idea={idea} questions={result.questions} disabled={busy || isActive(idea)} submit={submit} />}
          </article>
        })}
      </section>
    </>}
  </main>
}
