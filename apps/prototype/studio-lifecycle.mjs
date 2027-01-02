import { maxItems, requirePreview, wantsPreview } from './studio-screen-model.mjs'
import { guidance } from './studio-answers.mjs'
import { sourcePin } from './studio-files.mjs'
import { generatePreview, validateDraft, validateShipments } from './studio-generated-preview.mjs'
import { approvedEntries, role } from './studio-design.mjs'
import { createHash, randomUUID } from 'node:crypto'

export const stamp = () => new Date().toISOString()
export function required(value, limit, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) throw new Error(label)
  return value.trim()
}

export function workspace(state, id, allowArchived = false) {
  const product = state.products.find(item => item.id === id)
  if (!product) throw new Error('Workspace not found.')
  if (product.archivedAt && !allowArchived) throw new Error('Restore this workspace before changing it.')
  return product
}

export function needsInitialPrototype(idea) {
  const discovery = idea?.discovery
  const answers = idea?.answers ?? []
  return Boolean(idea && !idea.prototype && idea.lifecycle !== 'stopped' && discovery?.status === 'passed' &&
    discovery.result?.questions.length === answers.length && answers.every(answer => typeof answer === 'string' && answer.trim()))
}

export function generateInitialPrototype(state, idea) {
  if (needsInitialPrototype(idea) && state.products.some(product => product.id === idea.productId && !product.archivedAt)) {
    lifecycleMutation(state, { action: 'generate-prototype', ideaId: idea.id })
  }
}

// A named target can block a mismatched operation, never redirect one.
export function checkBugRepository(product, idea) {
  const named = /^\s*(?:\*\*)?(?:target\s+)?repository(?:\*\*)?:[ \t]*(?:\*\*)?[ \t]*[<\x60]?(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)\/?[>\x60]?[ \t]*$/gim
  for (const [, slug] of idea.description.matchAll(named)) {
    const target = slug.replace(/\.git$/i, '')
    if (product.repository.toLowerCase() !== 'https://github.com/' + target.toLowerCase())
      throw Error('This bug report names ' + target + '. Open that workspace or correct the repository in the brief.')
  }
}

// Only operator-entered text can nominate files. Selection is separate from nomination.
export function workflowChoices(idea) {
  const text = [idea.title, idea.description, idea.reason, idea.additionalInstructions, ...(idea.answers ?? [])].join('\n')
  const matches = text.matchAll(/(?:^|[\s\x60"'(])(?:\.\/)?(\.github\/workflows\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,194}\.ya?ml)(?=$|[\s\x60"',;:)]|\.(?:\s|$))/g)
  return [...new Set(Array.from(matches, match => match[1]))]
}

// Authorize precisely the brief shown to the operator, never a later edit.
export function bugFixToken(product, idea) {
  const draft = idea.prototype
  if (product.archivedAt || idea.lifecycle === 'stopped' || idea.cancellation || idea.pendingFiles ||
      wantsPreview(idea) || approvedEntries(idea).some(file => ['prototype', 'index'].includes(role(file.name)))) return
  if (draft) {
    const generated = idea.workType === 'bug-fix' && draft.design?.kind === 'generated'
    if (draft.decision || draft.invalid || (!generated && (draft.screens || draft.design || draft.artifact?.kind !== 'requirements')) ||
        idea.discovery?.status !== 'passed' || draft.source !== idea.discovery.runId ||
        draft.sourcePin !== sourcePin(idea) || !Array.isArray(idea.discovery.result?.questions) ||
        idea.discovery.result.questions.length !== (idea.answers ?? []).length) return
  } else if (idea.discovery) return
  return createHash('sha256').update(JSON.stringify([product.id, product.repository, idea.id, idea.title,
    idea.description, idea.reason, idea.additionalInstructions, idea.answers, idea.afterId, idea.workType,
    idea.history, idea.files, sourcePin(idea), draft?.digest])).digest('hex')
}

export function approveBugFix(state, idea, token, workflows = []) {
  const product = workspace(state, idea.productId)
  checkBugRepository(product, idea)
  if (!token || token !== bugFixToken(product, idea)) throw Error('Refresh the idea and review its current requirements before fixing.')
  const choices = workflowChoices(idea)
  if (!Array.isArray(workflows) || workflows.length > 39 || new Set(workflows).size !== workflows.length ||
      workflows.some(path => !choices.includes(path))) throw Error('Select only workflow files named in the current brief.')
  if (idea.prototype?.design?.kind === 'generated') {
    validateDraft(idea.id, idea.prototype)
    idea.prototypeHistory ??= []
    idea.prototypeHistory.push(idea.prototype)
    delete idea.prototype
  }
  if (!idea.prototype) {
    const draft = {
      id: randomUUID(), revision: Math.max(0, ...(idea.prototypeHistory ?? []).map(item => item.revision)) + 1,
      source: 'bug-fix', title: idea.title, brief: idea.description, sourcePin: sourcePin(idea),
      steps: ['Reproduce the reported failure.', 'Identify the cause and make the smallest correction.'],
      acceptance: ['Add a regression test that fails before the correction and passes afterwards.', 'Run the existing project checks.'],
      additionalInstructions: idea.additionalInstructions ?? '', changes: idea.reason,
      priorRounds: guidance(idea).rounds, clarifications: [], createdAt: stamp(),
    }
    const artifact = generatePreview(idea.id, draft)
    idea.prototype = { ...draft, artifact, digest: artifact.digest }
  }
  lifecycleMutation(state, { action: 'decide-prototype', decision: 'approve', ideaId: idea.id, digest: idea.prototype.digest })
  idea.prototype.decision.mode = 'bug-fix'
  if (workflows.length) idea.prototype.decision.workflows = [...workflows]
}

export function lifecycleMutation(state, data) {
  if (['archive-workspace', 'restore-workspace', 'delete-workspace'].includes(data.action)) {
    const product = workspace(state, data.productId, true)
    if (data.action === 'archive-workspace') {
      if (state.ideas.some(idea => idea.productId === product.id && (idea.discovery?.status === 'running' || idea.refinement || idea.cancellation))
        || product.environment?.operation || product.test?.status === 'starting') throw new Error('Wait for active work or stop it before archiving.')
      product.archivedAt ??= stamp()
    } else if (data.action === 'restore-workspace') {
      delete product.archivedAt
    } else {
      if (!product.archivedAt || data.confirmation !== product.name) throw new Error('Archive this workspace and confirm its exact name.')
      if (product.environment?.current || product.test || product.environment?.operation || product.cleanup?.length) {
        throw new Error('Stop this workspace’s managed containers before deleting its records.')
      }
      state.products = state.products.filter(item => item.id !== product.id)
      state.ideas = state.ideas.filter(item => item.productId !== product.id)
    }
    return
  }
  if (data.action === 'create-feature' || data.action === 'retire-feature') {
    const product = workspace(state, data.productId)
    product.features ??= []
    if (data.action === 'create-feature') {
      const name = required(data.name, 160, 'Enter a feature name.')
      if (product.features.some(item => item.name.toLowerCase() === name.toLowerCase())) throw new Error('This feature already exists.')
      const detail = required(data.detail, 2000, 'Describe the feature.')
      const idea = state.ideas.find(item => item.id === data.ideaId && item.productId === product.id)
      if (data.ideaId && !idea) throw new Error('That work item is outside this workspace.')
      const id = randomUUID()
      product.features.push({ id, name, detail, createdAt: stamp() })
      if (idea) idea.featureId = id
    } else {
      const feature = product.features.find(item => item.id === data.featureId)
      if (!feature || feature.retiredAt) throw new Error('Feature is missing or already retired.')
      feature.retirementReason = required(data.reason, 500, 'Enter a retirement reason.')
      feature.retiredAt = stamp()
    }
    return
  }
  const idea = state.ideas.find(item => item.id === data.ideaId)
  workspace(state, idea?.productId)
  if (idea.lifecycle === 'stopped') throw new Error('Rework this idea before starting prototype work.')
  if (data.action === 'generate-prototype') {
    if (idea.discovery?.status !== 'passed' || !idea.discovery.result) throw new Error('Complete discovery before generating the prototype.')
    if (idea.discovery.result.questions.length !== (idea.answers?.length ?? 0)) {
      throw new Error('Save all discovery answers before generating the prototype.')
    }
    let damaged = false
    if (idea.prototype?.artifact || idea.prototype?.test?.digest) {
      try { validateDraft(idea.id, idea.prototype) } catch { damaged = true }
    }
    if (idea.prototype && !damaged && idea.prototype.decision?.status !== 'changes-requested') {
      throw new Error('Request changes on the current revision before generating another.')
    }
    const prior = idea.prototype
    let steps = idea.discovery.result.requirements
    if (prior && !damaged) {
      if (!Array.isArray(data.steps) || !data.steps.length || data.steps.length > maxItems) {
        throw new Error('Enter 1–' + maxItems + ' revised walkthrough steps.')
      }
      steps = data.steps.map(step => required(step, 500, 'Each walkthrough step needs text.'))
      if (JSON.stringify(steps) === JSON.stringify(prior.steps)) throw new Error('Revise the walkthrough steps before requesting a new review.')
    }
    const revision = Math.max(prior?.revision ?? 0, ...(idea.prototypeHistory ?? []).map(item => item.revision)) + 1
    const draft = {
      id: randomUUID(), revision, source: idea.discovery.runId,
      title: idea.title, brief: idea.description, sourcePin: sourcePin(idea),
      steps,
      ...(idea.discovery.result.journey ? { journey:idea.discovery.result.journey } : {}),
      ...(idea.discovery.result.design ? { design:idea.discovery.result.design } : {}),
      acceptance: idea.discovery.result.acceptance,
      ...(idea.discovery.result.screens ? { screens: idea.discovery.result.screens } : {}),
      additionalInstructions: idea.additionalInstructions ?? '',
      priorRounds: guidance(idea).rounds.filter(round => round.runId !== idea.discovery.runId),
      clarifications: idea.discovery.result.questions.map((question, index) => ({
        question, answer: idea.answers[index],
      })),
      changes: prior?.decision?.feedback,
      createdAt: stamp(),
    }
    if (prior) {
      idea.prototypeHistory ??= []
      idea.prototypeHistory.push(prior)
    }
    const artifact = generatePreview(idea.id, draft)
    idea.prototype = { ...draft, artifact, digest: artifact.digest }
    return
  }
  const prototype = idea.prototype
  if (!prototype || prototype.digest !== data.digest) throw new Error('This prototype revision has changed. Reopen the current revision.')
  validateDraft(idea.id, prototype)
  if (data.action === 'test-prototype') {
    if (prototype.decision) throw new Error('This revision already has a decision.')
    if (prototype.artifact?.kind === 'html') validateShipments(data.shipments)
    if (!Array.isArray(data.checked) || !data.checked.every(Number.isInteger) || [...new Set(data.checked)].sort((a, b) => a - b).join() !== prototype.steps.map((_, index) => index).join()) {
      throw new Error('Exercise every step before completing the test.')
    }
    prototype.test = { digest: prototype.digest, at: stamp(), note: typeof data.note === 'string' ? data.note.trim().slice(0, 500) : '' }
  } else if (data.action === 'decide-prototype') {
    if (prototype.decision) throw new Error('A decision already exists for this revision.')
    if (data.decision === 'approve' && idea.workType === 'bug-fix') checkBugRepository(workspace(state, idea.productId), idea)
    if (data.decision === 'approve') requirePreview(idea)
    if (data.decision === 'approve' && !idea.pendingFiles && (!prototype.test || !prototype.artifact || prototype.test.digest === prototype.digest)) prototype.decision = { status: 'approved', at: stamp() }
    else if (data.decision === 'request-changes') {
      prototype.decision = { status: 'changes-requested', at: stamp(), feedback: required(data.feedback, 1000, 'Describe the required changes.') }
    } else throw new Error('Resolve pending files or refresh the current revision.')
  }
}
