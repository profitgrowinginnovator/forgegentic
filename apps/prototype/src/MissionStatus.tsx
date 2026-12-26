import { useEffect, useState } from 'react'

const phases = {
  planning: ['Plan review', 'Review', 'The coordinator is checking the plan and its required controls.'],
  revise: ['Plan revision needed', 'Decision needed', 'Inspect the recommendation and use revise-plan to prepare a correction.'],
  waiting: ['Independent plan review', 'Decision needed', 'An independent reviewer must sign the exact plan before work can start.'],
  delivered: ['Review delivered', 'Review', 'Run advance to process the signed decision.'],
  reconcile: ['Delivery interrupted', 'Decision needed', 'Resubmit the same signed decision to reconcile the host event.'],
  queued: ['Queued', 'Build', 'The plan passed review. Check the coordinator for dispatch.'],
  building: ['Building', 'Build', 'The implementation worker is running.'],
  repairing: ['Repairing', 'Build', 'The worker is addressing the failed checks.'],
  verifying: ['Verifying', 'Verify', 'The verifier is checking the frozen candidate.'],
  verified: ['Verified · integration pending', 'Review', 'Inspect the candidate and its evidence before deciding whether to integrate.'],
  decision: ['Integration decision recorded', 'Review', 'Inspect integration status before resuming the coordinator.'],
  integrated: ['Integrated', 'Review', 'Check the delivery record. Release requires a separate decision.'],
  cancelled: ['Cancelled', 'Stopped', 'Inspect the run journal before starting new work.'],
  failed: ['Mission failed', 'Decision needed', 'Inspect the last attempt and its diagnostic.'],
  budget: ['Budget exhausted', 'Stopped', 'The coordinator stopped at the approved limit.'],
  paused: ['Paused', 'Build', 'Review the run before resuming dispatch.'],
  blocked: ['Mission blocked', 'Decision needed', 'Check the linked journal, reviewer authority and evidence.'],
  unavailable: ['Status unavailable', 'Decision needed', 'Check Studio and the local coordinator before continuing.']
} as const
type Phase = keyof typeof phases
type Row = { idea:string; phase:Phase; attempt?:number; commit?:string; subject?:string }
export type Mission = Row & {label:string; stage:string; action:string; active:boolean; approval:boolean}
function describe(row:Row):Mission {
  const [label,stage,action]=phases[row.phase]
  return {...row,label,stage,action,active:['planning','building','repairing','verifying'].includes(row.phase),
    approval:row.phase==='waiting'||row.phase==='verified'}
}

export function useMissions(product?:{id:string;repository:string}) {
  const id=product?.id, repo=product?.repository
  const [state,setState]=useState<{id:string;repo:string;rows:Mission[];failed:boolean}>()
  useEffect(()=>{
    if(!id || !repo?.startsWith('/'))return
    const control=new AbortController()
    let timer:ReturnType<typeof setTimeout>
    async function poll(id:string,repo:string){
      try{
        const result=await fetch('/api/v1/studio-missions',{cache:'no-store',signal:control.signal,
          headers:{'X-Forgegentic-Workspace':encodeURIComponent(repo),'X-Forgegentic-Product':id}})
        if(!result.ok)throw Error()
        const rows=(await result.json() as Row[]).map(describe)
        if(!control.signal.aborted)setState({id,repo,rows,failed:false})
      }catch{
        if(!control.signal.aborted)setState(previous=>({id,repo,failed:true,
          rows:previous?.id===id && previous.repo===repo ? previous.rows.map(r=>describe({idea:r.idea,phase:'unavailable'})):[]}))
      }
      if(!control.signal.aborted)timer=setTimeout(()=>void poll(id,repo),10000)
    }
    void poll(id,repo)
    return ()=>{ control.abort();clearTimeout(timer) }
  },[id,repo])
  return state && state.id===id && state.repo===repo ? state : undefined
}

export function MissionDetails({mission,title}:{mission:Mission;title:string}) {
  return <section className="wp-panel" aria-label="Solution delivery">
    <div className="wp-panel-head"><h2>{title}</h2><strong>{mission.label}</strong></div>
    <div className="wp-content">
      <p>{mission.action}</p>
      {mission.attempt!==undefined && <p>Attempts recorded · {mission.attempt}</p>}
      {mission.subject && <p>Plan subject <code>{mission.subject}</code></p>}
      {mission.commit && <p>Candidate <code>{mission.commit}</code></p>}
      <p>Use <code>forgegentic integration-status-summary "$RUN"</code> for the complete journal view.</p>
    </div>
  </section>
}
