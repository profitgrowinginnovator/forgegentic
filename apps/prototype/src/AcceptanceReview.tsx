import { useState } from 'react'

export type Acceptance = {
  busy?: boolean
  message: string
  package?: string
  revision?: string
  id?: string
  independent?: string
  rationale?: string
  owner?: string
  repair?: string
  cases?: {id:string; observed:string; limitations:string[]}[]
}

export default function AcceptanceReview({result, ideaId, busy, mutate}: {
  result: Acceptance
  ideaId: string
  busy: boolean
  mutate: (data: Record<string,unknown>)=>Promise<unknown>
}) {
  const [note,setNote] = useState('')
  const [choice,setChoice] = useState('')
  return <section aria-label="Package acceptance">
    <h3>{result.package} Acceptance</h3>
    <p role="status">{result.message}</p>
    {result.revision && <p>Merge <code>{result.revision}</code></p>}
    {result.id && <p>Subject <code>{result.id}</code></p>}
    {result.independent && <p>Independent review · {result.independent} · {result.rationale}</p>}
    {result.cases?.map(row=><details key={row.id}><summary>{row.id}</summary>
      <p>{row.observed}</p>{row.limitations?.map((item,i)=><p key={i}>{item}</p>)}</details>)}
      {result.repair && <button className="button" disabled={busy || result.busy}
        onClick={()=>void mutate({action:'acceptance-repair',ideaId,observation:result.repair})}>Build repair for failed checks</button>}
    {result.owner ? <p>Owner · {result.owner}</p> : <>
      <button className="button" disabled={busy || result.busy} onClick={()=>void mutate({action:'acceptance-refresh',ideaId})}>Check acceptance evidence</button>
      {!result.busy && result.independent==='APPROVED' && result.id && <form onSubmit={event=>{
        event.preventDefault()
        if (choice && note.trim()) void mutate({action:'acceptance-owner',ideaId,subject:result.id,status:choice,rationale:note})
      }}>
        <label>Walkthrough result<textarea required value={note} onChange={e=>setNote(e.target.value)}/></label>
        <label>Owner decision<select required value={choice} onChange={e=>setChoice(e.target.value)}>
          <option value="">Choose a decision</option><option value="APPROVED">Approve</option><option value="REJECTED">Reject</option>
        </select></label>
        <p>This decision is permanent for this evidence.</p>
        <button className="button" disabled={busy || !choice || !note.trim()}>Record owner decision</button>
      </form>}
    </>}
  </section>
}
