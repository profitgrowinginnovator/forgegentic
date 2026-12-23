import { isAttachmentPrototype } from './AttachmentPrototype'
import { useState } from 'react'
import type { Prototype, Screen } from './studio-types'

// Previously approved revisions are immutable. Derive their sample interaction
// at display time without re-signing the report or changing the approved draft.
export function prototypeScreens(draft?: Prototype): Screen[] | undefined {
  if (!draft) return
  if (draft.screens?.length) return draft.screens
  if (draft.artifact?.html || isAttachmentPrototype(draft) ||
      (draft.acceptance?.some(item => /\bchecklist\b/i.test(item)) &&
       draft.acceptance.some(item => /\b(add|complete)\b/i.test(item)))) return
  const brief = [draft.title, draft.brief, draft.additionalInstructions, draft.changes].join(' ')
  if (/\b(?:backend[- ]only|api[- ]only|cli[- ]only|no (?:new )?(?:ui|user interface))\b/i.test(brief)) return
  const text = [brief, ...(draft.steps ?? []), ...(draft.acceptance ?? [])].join(' ')
  if (/\b(?:version|upgrade)\b/i.test(text) && /\b(?:updat\w*|upgrade)\b/i.test(brief) && /\brestart\b/i.test(text)) {
    return [
      { title: 'Studio updates', detail: 'Running v0.3.17 · Installed v0.3.17', actions: [{label:'Check for updates', next:1}] },
      { title: 'Update available', detail: 'v0.3.18 · Review the release before restarting.', actions: [{label:'Update and restart',next:2},{label:'Later',next:0}] },
      { title: 'Studio is up to date', detail: 'Running v0.3.18 · Workspace restored.', actions: [{label:'Done',next:0}] },
    ]
  }
  if (!/\b(?:UI|UX|user interface|web (?:app|interface|page|ui)|frontend|front-end|dashboard|dialog|toolbar|popup|modal|sidebar|screen|form|button|graphical|layout)\b/i.test(text)) return
  if (/\bfindings?\b/i.test(text) && /\bremediat\w*/i.test(text)) return [
    { title: 'Assessment findings', detail: 'Policy v2 · Retention · Missing evidence', actions: [{label:'View finding',next:1}] },
    { title: 'Remediation', detail: 'Clause 4 · Attach a retention record before closing this finding.', fields: ['Owner'], actions: [{label:'Assign action',next:2},{label:'Back',next:0}] },
    { title: 'Action assigned', detail: 'Evidence pending · Review required.', actions: [{label:'View findings',next:0}] },
  ]
  const steps = [draft.changes, ...(draft.steps ?? [])].filter((s): s is string => !!s)
  if (!steps.length) return
  return steps.map((detail, index) => ({
    title: draft.title, detail,
    actions: [{label: index + 1 < steps.length ? 'Continue' : 'Start over', next:(index + 1) % steps.length},
      ...(index ? [{ label:'Back', next:index - 1 }] : [])],
  }))
}

export default function ScreenPrototype({ screens }: { screens: Screen[] }) {
  const [index, navigate] = useState(0)
  const [values, setValues] = useState<Record<string, string>>({})
  const current = screens[index]
  return <section className="wp-panel" aria-label="Interactive prototype">
    <div className="wp-panel-head"><small>Interactive prototype · Sample data only</small>
      <button type="button" className="wp-link" onClick={() => { setValues({}); navigate(0) }}>Reset preview</button></div>
    <div className="wp-content studio-stage-section">
      <h3 aria-live="polite">{current.title}</h3>
      <p>{current.detail}</p>
      {current.fields?.map((label, i) => <label className="studio-form" key={i}>{label}
        <input autoComplete="off" maxLength={120} value={Object.hasOwn(values, label) ? values[label] : ''}
          onChange={e => setValues({...values, [label]:e.target.value})}/></label>)}
      {!current.fields?.length && Object.entries(values).map(([label,value]) => <p key={label}>{label} · {value}</p>)}
      <div className="actions">{current.actions.map(({label,next}, i) =>
        <button type="button" className={i ? 'button' : 'button primary'} key={i} onClick={() => navigate(next)}>{label}</button>)}</div>
    </div>
  </section>
}
