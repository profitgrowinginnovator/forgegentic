import { useState } from 'react'

type View = {
  width: number; actions: string[]; difference: number | null
  reference?: string; actual?: string; result?: string
}
export type Evidence = { commit: string; passed: boolean; findings: string[]; views: View[] }

export default function BrowserReview({ evidence }: { evidence: Evidence }) {
  const [index, select] = useState(() => evidence.findings.some(text=>text.startsWith('390px:')) ? 1 : 0)
  const view = evidence.views[index]
  const findings = evidence.findings.filter(item => !/^\d+px:/.test(item) || item.startsWith(view.width+'px:'))
  return <section className="wp-panel" aria-label="Browser review">
    <div className="wp-content studio-stage-section">
      <h3>Browser review · {evidence.passed ? 'Passed' : 'Needs attention'}</h3>
      <div className="actions">
        {['Desktop','Mobile'].map((label,i)=><button type="button" className="wp-button" key={label}
          aria-pressed={index === i} onClick={()=>select(i)}>{label}</button>)}
      </div>
      <p>{view.width} px · {view.actions.length} {view.actions.length===1?'action':'actions'}
        {view.difference !== null && <span title="Mean colour difference across the starting screenshots. Review visual quality separately."> · {view.difference}% average colour difference</span>}
      </p>
      {view.actions.length>0 && <p>{view.actions.join(' → ')}</p>}
      {findings.map((item,i)=><p key={i}>{item}</p>)}
      <div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(240px,100%),1fr))',gap:16}}>
        {(['reference','actual','result'] as const).map((key,i)=>{
          const label=['Approved design','Candidate','After walkthrough'][i]
          return view[key] && <figure key={key} style={{margin:0}}>
            <figcaption>{label}</figcaption>
            <img alt={label+' at '+view.width+' pixels'} src={'data:image/jpeg;base64,'+view[key]}
              style={{width:'100%',maxHeight:'55vh',objectFit:'contain',objectPosition:'top'}}/>
          </figure>
        })}
      </div>
    </div>
  </section>
}
