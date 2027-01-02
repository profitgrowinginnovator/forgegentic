import { sourcePin } from './studio-files.mjs'
import { generatePreview, validateDraft } from './studio-generated-preview.mjs'
import { audiences, productDecisions } from './studio-decisions.mjs'
import { guidance } from './studio-answers.mjs'

export function beginRefinement(idea, data, runId) {
  const {operation, reason, level = idea.discoveryLevel ?? 'owner'} = data
  if (!['prototype','update','restart'].includes(operation) || typeof level !== 'string' || !Object.hasOwn(audiences,level) ||
      typeof reason !== 'string' || !reason.trim() || reason.length > 500) throw Error('Choose a refinement and describe the change.')
  if (idea.discovery?.status !== 'passed' || !idea.discovery.result || idea.discovery.runId !== data.runId ||
      idea.prototype?.digest !== data.digest || idea.prototype?.decision?.status === 'approved' ||
      idea.refinement || idea.pendingFiles || idea.lifecycle === 'stopped') throw Error('Refresh the current discovery and prototype before revising.')
  if (operation === 'prototype') {
    if (!idea.prototype || idea.prototype.source !== data.runId || idea.prototype.sourcePin !== sourcePin(idea)) {
      throw Error('Review the current source files before revising the prototype.')
    }
    validateDraft(idea.id, idea.prototype)
  }
  idea.refinement = {operation, level, reason:reason.trim(), digest:data.digest, source:data.runId,
    sourcePin:sourcePin(idea), status:'running', runId, deadline:Date.now() + 750000}
  delete idea.refinementError
  return {...idea, discoveryLevel:level, reason:reason.trim()}
}

export function finishRefinement(idea, job) {
  const pending = idea.refinement
  if (!pending || pending.runId !== job.runId) return
  delete idea.refinement
  if (job.status !== 'passed' || idea.discovery?.runId !== pending.source || idea.prototype?.digest !== pending.digest ||
      idea.prototype?.decision?.status === 'approved' || idea.pendingFiles || idea.lifecycle === 'stopped' ||
      pending.sourcePin !== sourcePin(idea)) {
    idea.refinementError = 'The revision could not be applied. Your previous work is unchanged. ' + (job.error ?? 'Refresh and try again.')
    return
  }
  const prior = idea.prototype
  if (pending.operation === 'prototype') {
    validateDraft(idea.id,prior)
    const {test,decision,digest,artifact,screens,journey,design,...base} = prior
    const draft = {...base, id:job.runId, revision:prior.revision+1, changes:pending.reason,
      createdAt:new Date().toISOString(), design:job.result.design, journey:job.result.journey,
      ...(job.result.screens && {screens:job.result.screens})}
    if (!draft.design || draft.design.sha256 === design?.sha256) {
      idea.refinementError = 'The design did not change. Refine the prototype again with more detail.'
      return
    }
    const next = generatePreview(idea.id,draft)
    ;(idea.prototypeHistory ??= []).push(prior)
    idea.prototype = {...draft, artifact:next, digest:next.digest}
    return
  }
  const result = productDecisions(job.result, pending.level, guidance(idea).rounds)
  ;(idea.history ??= []).push({discovery:idea.discovery, answers:idea.answers ?? [],
    additionalInstructions:idea.additionalInstructions, reason:pending.reason, recordedAt:new Date().toISOString()})
  if (prior) (idea.prototypeHistory ??= []).push(prior)
  delete idea.prototype
  delete idea.answers
  idea.reason = pending.reason
  idea.discoveryLevel = pending.level
  idea.discovery = {status:'passed', runId:job.runId, operation:pending.operation, result}
}
