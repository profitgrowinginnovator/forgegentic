import { useRef, useState } from 'react'
import { bytes, limits, validate } from '../studio-answers.mjs'
import type { Idea } from './ProductStudio'

type Props = {
  idea: Idea
  questions: string[]
  disabled: boolean
  submit: (answers: string[], instructions: string) => Promise<boolean>
}

export default function DiscoveryForm({ idea, questions, disabled, submit }: Props) {
  const key = JSON.stringify(['studio.discovery', idea.draftOwner, idea.productId, idea.id, idea.discovery?.runId, questions])
  const submitted = Boolean(idea.answers?.length)
  const initial = [...questions.map((_,i) => idea.answers?.[i] ?? ''), idea.additionalInstructions ?? '']
  const [draft, setDraft] = useState<string[] | null>(() => {
    if (!submitted) try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
      if (Array.isArray(saved) && saved.length === initial.length && saved.every(v => typeof v === 'string')) return saved
    } catch { /* Storage may be disabled. */ }
    return null
  })
  const [warning, warn] = useState('')
  const [error, report] = useState('')
  const pending = useRef(false)
  const values = submitted ? initial : draft ?? initial
  const total = values.reduce((n,v) => n + bytes(v), 0)
  function save(next: string[] | null) {
    setDraft(next)
    report('')
    try {
      if (next) localStorage.setItem(key, JSON.stringify(next))
      else localStorage.removeItem(key)
      warn('')
    } catch { warn('Browser storage unavailable. Copy your edits before leaving.') }
  }
  return <form className="studio-form discovery-form" noValidate onSubmit={async event => {
    event.preventDefault()
    if (disabled || pending.current || submitted) return
    const answers = values.slice(0,-1)
    const instructions = values[questions.length]
    const message = validate(answers, instructions, questions.length)
    if (message) return report(message)
    pending.current = true
    try {
      if (await submit(answers, instructions)) save(null)
      else report('Could not confirm submission. Check the workspace error and retry.')
    } catch { report('Connection failed. Retry when connected.') }
    finally { pending.current = false }
  }}>
    <h4>Clarification questions · {submitted ? 'Submitted' : draft ? 'Draft' : 'Needs answers'}</h4>
    {[...questions, 'Additional instructions (optional)'].map((label,i) => {
      const optional = i === questions.length
      const size = bytes(values[i])
      const limit = optional ? limits.instructions : limits.answer
      const suggestion = idea.discovery?.result?.suggestions?.[i]
      const setAnswer = (text:string) => save(values.map((v,j) => i === j ? text : v))
      return <div key={i} className="discovery-decision">
        {suggestion && <fieldset disabled={disabled || submitted}>
          <legend>{label}</legend>
          {suggestion.options.map((option,index) => <label className="discovery-choice" key={option}>
            <input type="radio" name={'choice-'+i} checked={values[i]===option} onChange={()=>setAnswer(option)}/>
            <span>{option}{index === 0 && <strong> · Recommended</strong>}</span>
          </label>)}
          <small>{suggestion.why}</small>
        </fieldset>}
        <label>{suggestion ? 'Your answer · choose above or write your own' : label}
        {optional && <small>Add guidance, constraints, corrections or priorities that apply to this discovery submission.</small>}
        <textarea aria-label={label} required={!optional} rows={suggestion ? 2 : 6} disabled={disabled} readOnly={submitted}
          value={values[i]} onChange={e => setAnswer(e.target.value)}/>
        <small>{size} / {limit} bytes{size > limit && ' · Shorten this field before submitting.'}</small>
        </label>
      </div>
    })}
    <small>{total} / {limits.total} bytes combined</small>
    {(error || warning) && <p role="alert">{error} {warning}</p>}
    {!submitted && <button className="button primary" disabled={disabled}>Continue to prototype</button>}
    {!submitted && draft && <button type="button" disabled={disabled} onClick={() => save(null)}>Discard draft</button>}
  </form>
}
