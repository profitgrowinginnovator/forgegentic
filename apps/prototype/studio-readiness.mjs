// Read-only companion to Studio. Decisions come from the operator's review record.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const text = value => typeof value === 'string' && value.trim().length > 0
const revision = value => text(value) && /^[a-f0-9]{40}$/.test(value)
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function review({ ideas, decisions }) {
  if (!Array.isArray(ideas) || !ideas.length || !Array.isArray(decisions) ||
      new Set(ideas.map(i => i.id)).size !== ideas.length) throw Error('Invalid review record')
  const rows = ideas.map(idea => {
    const { id, repository, baseline, scope, prerequisites, outcome, pause, candidate } = idea
    if (![id, repository, scope, outcome, idea.author].every(text) || !revision(baseline) ||
        !Array.isArray(prerequisites)) throw Error('Incomplete idea ' + id)
    const reasons = []
    const pin = digest([id, repository, baseline, scope, prerequisites, outcome, idea.manifest])
    const approved = (action, target) => decisions.some(d => d.action === action &&
      d.id === id && d.target === target && text(d.owner) && text(d.evidence))
    for (const dep of prerequisites) {
      const source = ideas.find(i => i.id === dep.id && i.repository === dep.repository)
      if (!source || source === idea || !revision(dep.revision) || source.candidate !== dep.revision ||
          !accepted(source)) reasons.push('Waiting for ' + dep.id + '@' + dep.revision)
    }
    if (!approved('scope', pin)) reasons.push('Owner scope approval required')
    let resumeTarget
    if (Object.hasOwn(idea, 'pause')) {
      if (!pause || ![pause.id, pause.work, idea.manifest, pause.documents].every(text) ||
          !revision(pause.rollback)) throw Error('Incomplete pause ' + id)
      const fix = pause.resolution
      if (!fix || !['promotion','alternative'].includes(fix.kind) ||
          !revision(fix.revision) || !approved(fix.kind, fix.revision)) reasons.push('Paused pending resolution')
      else {
        resumeTarget = digest([pin, pause])
        if (!approved('resume', resumeTarget)) reasons.push('Paused pending separate resume approval')
      }
    }
    const status = reasons.length ? 'blocked' : accepted(idea) ? 'independently accepted' :
      revision(candidate) ? 'waiting for review' : idea.running === true ? 'in progress' : 'ready'
    return { id, repository, baseline, candidate, prerequisites, outcome, pin, resumeTarget, status, reasons }
  })
  // Only reviewed roots can unlock their descendants. Cycles stay blocked.
  const cleared = new Set()
  let size
  do {
    size = cleared.size
    for (const row of rows) {
      if (row.status === 'independently accepted' && row.prerequisites.every(d => cleared.has(d.id)))
        cleared.add(row.id)
    }
  } while (size !== cleared.size)
  for (const row of rows) {
    for (const dep of row.prerequisites) {
      if (!cleared.has(dep.id)) {
        row.status = 'blocked'
        const reason = 'Waiting for ' + dep.id + '@' + dep.revision
        if (!row.reasons.includes(reason)) row.reasons.push(reason)
      }
    }
  }
  return rows
}

function accepted({ candidate, verification, author, baseline }) {
  return revision(candidate) && verification?.revision === candidate &&
    verification.baseline === baseline && verification.passed === true &&
    text(verification.reviewer) && verification.reviewer !== author && text(verification.evidence)
}

export function assess(failure) {
  const { classification, proposal } = failure
  if (failure.reproductionImpossible === true) return { classification: 'environmental issue' }
  if (['product defect','missing input','environmental issue'].includes(classification)) return { classification }
  const fields = ['benchmark','expected','observed','reuse','integration','extension','human',
    'effort','scope','protectedTests','reviewer','rollback']
  if (classification === 'missing platform capability' && failure.reusable === true &&
      Array.isArray(failure.evidence) && failure.evidence.every(text) &&
      new Set(failure.evidence).size >= 2 && fields.every(key => text(proposal?.[key])) &&
      proposal.expected !== proposal.observed)
    return { classification, draft: { repository: 'Forgegentic', status: 'draft',
      evidence: failure.evidence, proposal: Object.fromEntries(fields.map(key => [key, proposal[key]])) } }
  return { classification: 'unknown' }
}

if (import.meta.main) {
  const record = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  const ideas = review(record)
  console.log(JSON.stringify({ ideas, failures: (record.failures ?? []).map(assess) }, null, 2))
  if (ideas.some(i => i.status === 'blocked')) process.exitCode = 2
}
