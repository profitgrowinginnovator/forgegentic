import { beginRefinement, finishRefinement } from './studio-refinement.mjs'
import { audiences, productDecisions } from './studio-decisions.mjs'
import { mergeReviews } from './studio-merge-review.mjs'
import { approvedEntries, entryPoint, suppliedDesign, readDesign } from './studio-design.mjs'
import { fieldsError } from './studio-verify.mjs'
import { wantsPreview, discoveryBytes } from './studio-screen-model.mjs'
import { limits, validate, guidance, contextJSON } from './studio-answers.mjs'
import { schedules } from './studio-schedule.mjs'
import { dequeue, implemented, planningFields, planIdea } from './studio-backlog.mjs'
import { verifyStudioFiles, openInputs, reassessment, proposalFiles, validateSubmission, approveFiles, saveFiles, discoveryFiles } from './studio-files.mjs'
import { validateDraft } from './studio-generated-preview.mjs'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { managedWorkspaces } from './managed-workspaces.mjs'
import { ensureChecks } from './studio-github-checks.mjs'
import { candidateFingerprint, studioCandidates } from './studio-candidate.mjs'
import { studioVerifiers } from './studio-verifiers.mjs'
import { approveBugFix, bugFixToken, workflowChoices, checkBugRepository, generateInitialPrototype, lifecycleMutation, needsInitialPrototype, workspace } from './studio-lifecycle.mjs'
import { studioApprovedReleases } from './studio-approved-release.mjs'
import { studioVersionReleases } from './studio-version-release.mjs'
import { studioDeployApprovals } from './studio-deploy-approval.mjs'
import { bugOutcome, releaseHandoffActions, releaseIntent, reviewReleasePlan, studioReleaseHandoff } from './studio-release-handoff.mjs'
import { releaseActions, runReleaseAction } from './studio-releases.mjs'
import { discoveryStatus, startDiscovery, stopDiscovery, discoveryTimeout, discoveryFailure } from './studio-discovery.mjs'

const exec = promisify(execFile)
const text = (value, limit) => typeof value === 'string' && value.trim() && value.length <= limit

const revisions = new Map([['refine-prototype','prototype'], ['update-discovery','update'], ['restart-discovery','restart']])
const lifecycleActions = ['fix-bug', 'archive-workspace', 'restore-workspace', 'delete-workspace', 'create-feature', 'retire-feature',
  'generate-prototype', 'test-prototype', 'decide-prototype']
const candidateActions = ['acceptance-repair','acceptance-refresh','acceptance-owner','candidate-exception', 'candidate-pause', 'candidate-resume', 'candidate-cancel', 'candidate-start', 'candidate-refresh', 'candidate-status', 'candidate-review', 'candidate-content', 'candidate-rework', 'candidate-publish']
const verifierActions = ['verifier-suggest', 'verifier-approve', 'verifier-auto', 'verifier-status']

export function studioBridge({ repositories, stateRoot, engine, localUpgrade, updates, docker, store, hosted = false, checkout, enableGitHubSetup = false, releasePolicies = JSON.parse(process.env.FORGEGENTIC_RELEASE_POLICIES ?? "{}") }) {
  const draftOwner = createHash('sha256').update(JSON.stringify([process.getuid?.(), stateRoot])).digest('hex')
  const managed = !hosted && enableGitHubSetup ? managedWorkspaces({ root: stateRoot, engine, local: store }) : undefined
  const verifiers = managed && studioVerifiers(stateRoot, engine)
  const releaseHandoff = managed && studioReleaseHandoff(stateRoot)
  const candidates = managed && studioCandidates(stateRoot, engine, process.env.FORGEGENTIC_WORKSPACE_VERIFIERS ?? '{}', verifiers, ensureChecks)
  const read = options => managed ? managed.read(options) : store.read()
  const reviews = managed && mergeReviews(stateRoot,{engine})
  async function collect(target,refresh=false) {
    const state = await read({partial:true})
    const product = state.products.find(p=>p.id===target.productId && p.repository===target.repository && !p.archivedAt)
    const idea = state.ideas.find(i=>i.id===target.ideaId && i.productId===target.productId)
    if (!product || !idea?.sources || !state.bindings?.some(b=>b.repository===target.repository)) return
    let specification
    const [record] = await candidates.priorRecords(product,{},[idea],bytes=>{ specification=bytes })
    if (!record || updates?.paused) return
    const running=reviews.start(target,record,specification,refresh===true)
    if(refresh) return
    await running
    const outcome=reviews.get(target)
    // One repair per original approval. Never rebuild for missing evidence,
    // a rejected walkthrough, a historical merge or another repair attempt.
    if (!outcome?.autoRepair || record.repair || refresh || updates?.paused) return
    const latest=await read({partial:true})
    const approved=latest.ideas.find(i=>i.id===idea.id && i.productId===product.id)
    const owner=latest.products.find(p=>p.id===product.id && !p.archivedAt && p.repository===target.repository)
    const binding=latest.bindings?.find(b=>b.repository===target.repository)
    if(!owner || !binding || !approved || approved.lifecycle==='stopped' ||
      approved.prototype?.decision?.status!=='approved' ||
      candidateFingerprint(owner,approved)!==candidateFingerprint(product,idea) ||
      await candidates.planned(owner,approved)) return
    const current=await candidates.handle('candidate-status',owner,approved,{})
    if(current.status!=='passed'||current.commit!==target.commit||current.pr!==target.pr) return
    const repair=await reviews.repair(target,outcome.repair)
    if(!updates?.paused) await candidates.handle('candidate-start',owner,approved,
      {prototypeFingerprint:candidateFingerprint(owner,approved),repair,scope:['./']},binding.checkout,latest.ideas)
  }
  const deployApprovals = managed && studioDeployApprovals(stateRoot, undefined, async target => {
    const state = await read({partial:true})
    const product = state.products.find(item => item.id === target.productId && item.repository === target.repository && !item.archivedAt)
    const idea = state.ideas.find(item => item.id === target.ideaId && item.productId === target.productId)
    if (!product || !idea || idea.lifecycle === 'stopped' || idea.prototype?.decision?.status !== 'approved' ||
        !state.bindings?.some(binding => binding.repository === target.repository)) return false
    const candidate = await candidates.handle('candidate-status', product, idea, {})
    return candidate.status === 'passed' && candidate.commit === target.commit && candidate.pr === target.pr
  }, updates, collect)
  const releaseActive = async operation => {
    const state = await read({partial:true})
    const product = state.products.find(item => item.id === operation.productId && item.repository === operation.repository && !item.archivedAt)
    const idea = state.ideas.find(item => item.id === operation.ideaId && item.productId === operation.productId)
    if (!product || !idea || idea.lifecycle === 'stopped' || idea.prototype?.decision?.status !== 'approved' ||
        !state.bindings?.some(binding => binding.repository === operation.repository)) return false
    const candidate = await candidates.handle('candidate-status', product, idea, {})
    return candidate.status === 'passed' && candidate.pr === operation.pr &&
      (!operation.commit || candidate.commit === operation.commit)
  }
  async function onPublished(target, plan) {
    if (localUpgrade && plan.status === 'released' && await releaseActive(target)) {
      const idea = (await read({partial:true})).ideas.find(item => item.productId === target.productId && item.id === target.ideaId)
      if (idea) await localUpgrade.consider(target.repository, idea, plan)
    }
  }
  const versionReleases = managed && studioVersionReleases(stateRoot, engine, releaseHandoff, releaseActive, { onPublished, updates })
  const approvedReleases = managed && studioApprovedReleases(stateRoot, releaseHandoff, deployApprovals, versionReleases,
    record => releaseActive(record.target), undefined, onPublished, updates)
  const scope = (state, productId) => managed ? managed.scope(state, productId) : store
  async function ownDiscovery(state, idea, runId, requireOwner = false) {
    const repository = state.products.find(product => product.id === idea.productId)?.repository
    if (!requireOwner && !checkout && !state.bindings?.some(binding => binding.repository === repository)) return true
    if (!/^[a-f0-9-]{36}$/.test(runId)) return false
    try {
      const owner = JSON.parse(await readFile(join(stateRoot, 'discovery', runId, 'workspace.json'), 'utf8'))
      return owner.ideaId === idea.id && owner.productId === idea.productId
    } catch {
      return false
    }
  }
  async function discover(activeStore,id,allowed,localCheckout,scheduled, options = {}) {
    const runId = randomUUID()
    const input = await activeStore.change(async state => {
      const idea = state.ideas.find(item => item.id === id)
      const product = state.products.find(item => item.id === idea?.productId && allowed.includes(item.repository))
      if (!product) throw new Error('Unknown managed idea.')
      workspace(state, product.id)
      if (idea.workType === 'bug-fix') checkBugRepository(product, idea)
      if (idea.pendingFiles) throw Error('Approve pending files before resuming discovery.')
      if (idea.lifecycle === 'stopped') throw new Error('Send this idea for rework before starting discovery.')
      if (state.ideas.some(item => item.discovery?.status === 'running' || item.refinement)) throw new Error('A discovery run is already active.')
      if (scheduled && (idea.discovery || idea.prototype || idea.lifecycle || scheduler.pin(idea)!==scheduled.pin ||
        !(await scheduler.read(product,idea))?.waiting)) throw Error('Scheduled idea changed.')
      if (idea.afterId) {
        const prerequisite=state.ideas.find(t=>t.id===idea.afterId&&t.productId===product.id)
        if (!implemented(product, prerequisite, await localUpgrade?.receipt(idea.afterId))) throw Error('Waiting for the prerequisite to be implemented.')
      }
      dequeue(product,idea.id)
      if (options.operation) {
        return {idea:beginRefinement(idea, options, runId), product, operation:options.operation}
      }
      if (options.level !== undefined) {
        if (typeof options.level !== 'string' || !Object.hasOwn(audiences,options.level)) throw Error('Unknown discovery detail.')
        idea.discoveryLevel = options.level
      }
      if (idea.discovery?.status === 'passed') throw Error('Use Update discovery or Restart discovery to revise completed work.')
      const input = { ...idea }
      if (idea.prototype) {
        idea.prototypeHistory ??= []
        idea.prototypeHistory.push(idea.prototype)
        delete idea.prototype
      }
      if (idea.discovery) {
        idea.history ??= []
        idea.history.push({ discovery: idea.discovery, additionalInstructions: idea.additionalInstructions, answers: idea.answers ?? [] })
      }
      delete idea.answers
      delete idea.lifecycle
      idea.discovery = { status: 'running', runId, deadline: Date.now() + 750000 }
      return { idea: input, product }
    })
    let files
    try {
      files = await discoveryFiles(stateRoot,input.idea,input.product)
      if (Array.isArray(files) && files.length && input.idea.sources) {
        const pin = await discoveryFiles(stateRoot,input.idea,input.product,true)
        files = { ...pin, inline:files }
      }
      const records = candidates && input.product.repository.startsWith('https://github.com/')
        ? await candidates.priorRecords(input.product, input.idea, (await activeStore.read()).ideas) : []
      await startDiscovery({ engine, stateRoot, runId, ...input, files, records, remote: input.product.repository,
        product: { ...input.product, repository: await localCheckout(input.product.repository) ?? input.product.repository } })
    } catch (error) {
      await activeStore.change(state => {
        const idea = state.ideas.find(item => item.id === id)
        if (idea?.refinement?.runId === runId) finishRefinement(idea,{runId,status:'failed',error:'Could not start the revision.'})
        if (idea?.discovery?.runId === runId) idea.discovery = { ...idea.discovery, status: 'failed', error: files && !(error instanceof RangeError) ? 'Forgegentic could not start discovery.' : error.message }
      })
    }
  }

  const scheduler = !hosted && stateRoot ? schedules(stateRoot, async entry => {
    const state=await read({partial:true})
    const product=state.products.find(p=>p.id===entry.productId&&!p.archivedAt)
    const idea=state.ideas.find(t=>t.id===entry.ideaId&&t.productId===entry.productId)
    if (!product || !idea || idea.lifecycle || !await scheduler.read(product,idea)) return
    if(entry.weekly) return scheduler.check(product,idea,true)
    if (idea.discovery || idea.prototype || idea.pendingFiles || state.ideas.some(t=>t.discovery?.status==='running'||t.refinement)) return
    const dependency=state.ideas.find(t=>t.productId===product.id&&t.id===idea.afterId)
    if(!implemented(product,dependency,await localUpgrade?.receipt(idea.afterId))) return
    const binding=state.bindings?.find(b=>b.repository===product.repository)
    if(!binding&&!repositories.includes(product.repository))return
    if(binding&&await realpath(binding.checkout)!==binding.checkout)throw Error('Managed checkout changed.')
    await discover(await scope(state,product.id),idea.id,[product.repository],async()=>binding?.checkout??checkout,entry)
    await scheduler.remove(product,idea)
  }, updates) : undefined
  async function planningInputs(state, idea) {
    if (hosted || !idea) return
    const files = await discoveryFiles(stateRoot,idea,workspace(state,idea.productId),true)
    if (!files.sha256) return
    const context = {phase:'planning', worker:'studio-planner', attempt:randomUUID()}
    const entries = await openInputs(files,context,event => (idea.inputAudit ??= []).push(event))
    for (const input of entries) await input.read()
    const design = await suppliedDesign(stateRoot,idea,entries,wantsPreview(idea))
    if (design && idea.discovery?.result) idea.discovery.result.design = design
  }

  async function initialPlan(state, idea) {
    if (!needsInitialPrototype(idea) || idea.pendingFiles) return
    try {
      await planningInputs(state,idea)
    } catch (error) {
      idea.discovery = {...idea.discovery,status:'failed',error:error.message}
      return
    }
    generateInitialPrototype(state,idea)
  }

  async function load() {
    const state = await read({ partial: true })
    if (hosted) return { repositories, docker, ...state }
    for (const idea of state.ideas.filter(item => item.cancellation)) {
      if (!await ownDiscovery(state, idea, idea.cancellation)) continue
      await stopDiscovery(stateRoot, idea.cancellation)
      await (await scope(state, idea.productId)).change(saved => {
        const current = saved.ideas.find(item => item.id === idea.id)
        if (current?.cancellation === idea.cancellation) delete current.cancellation
      })
    }
    for (const idea of state.ideas) {
      if (!state.products.some(product => product.id === idea.productId && !product.archivedAt)) continue
      if (idea.refinement) {
        const job = idea.refinement
        if (!await ownDiscovery(state,idea,job.runId)) continue
        const current = await discoveryStatus(stateRoot,job,job.operation === 'prototype' || wantsPreview({...idea,reason:job.reason}))
        if (current.status !== 'running') await (await scope(state,idea.productId)).change(async data => {
          const saved = data.ideas.find(item => item.id === idea.id)
          if (saved?.refinement?.runId !== job.runId) return
          finishRefinement(saved,current)
          await initialPlan(data,saved)
        })
        continue
      }
      const discovery = idea.discovery
      const recover = discovery?.status === 'failed' && [fieldsError,discoveryTimeout,discoveryFailure].includes(discovery.error) &&
        !idea.prototype && !idea.pendingFiles && !idea.cancellation && idea.lifecycle !== 'stopped'
      if (discovery?.status === 'running' || recover) {
        if (!await ownDiscovery(state, idea, discovery.runId, recover)) continue
        const current = await discoveryStatus(stateRoot, discovery, wantsPreview(idea))
        if (current.status === 'running' || (recover && current.status !== 'passed')) continue
        await (await scope(state, idea.productId)).change(async data => {
          const saved = data.ideas.find(item => item.id === idea.id)
          if (saved?.discovery?.runId !== current.runId || saved.discovery.status !== discovery.status) return
          if (recover && (saved.discovery.error !== discovery.error || saved.pendingFiles || saved.prototype ||
              saved.cancellation || saved.lifecycle === 'stopped' || saved.productId !== idea.productId)) return
          if (current.status === 'passed') current.result = productDecisions(current.result, saved.discoveryLevel ?? 'owner', guidance(saved).rounds)
          saved.discovery = current
          await initialPlan(data, saved)
        })
      } else if (discovery?.status === 'passed' && idea.prototype && !idea.prototype.design &&
          !idea.prototype.decision && !idea.pendingFiles && idea.lifecycle !== 'stopped' &&
          entryPoint(approvedEntries(idea),wantsPreview(idea)) && await ownDiscovery(state,idea,discovery.runId,true)) {
        // Upgrade an undecided legacy draft once, preserving its prior identity and history.
        const target = structuredClone(idea)
        try { await planningInputs(state,target) } catch { continue }
        const design = target.discovery.result.design
        if (!design) continue
        await (await scope(state,idea.productId)).change(data => {
          const saved = data.ideas.find(item => item.id === idea.id)
          if (saved?.prototype?.digest !== idea.prototype.digest || saved.prototype.decision ||
              saved.discovery?.runId !== discovery.runId || saved.pendingFiles || saved.lifecycle === 'stopped') return
          try { validateDraft(saved.id,saved.prototype) } catch { return }
          saved.discovery.result.design = design
          saved.prototypeHistory ??= []
          saved.prototypeHistory.push(saved.prototype)
          delete saved.prototype
          generateInitialPrototype(data,saved)
        })
      } else if (needsInitialPrototype(idea)) {
        await (await scope(state, idea.productId)).change(async data => {
          await initialPlan(data, data.ideas.find(item => item.id === idea.id))
        })
      }
    }
    const history = await read({ partial: true })
    const bindings = history.bindings ?? []
    delete history.bindings
    for (const idea of history.ideas) {
      delete idea.bugFixToken
      delete idea.bugFixPreview
      delete idea.workflowChoices
      idea.draftOwner = draftOwner
      const product = history.products.find(item => item.id === idea.productId)
      delete idea.localDeployment
      const deployment = await localUpgrade?.receipt(idea.id)
      if(product && scheduler) idea.schedule=await scheduler.read(product,idea)
      if (deployment?.productId === idea.productId && idea.lifecycle !== 'stopped' && idea.prototype?.decision?.status==='approved' &&
          (!deployment.prototypeDigest || deployment.prototypeDigest===idea.prototype.digest)) idea.localDeployment = deployment
      if (idea.prototype?.artifact || idea.prototype?.test?.digest) {
        try { validateDraft(idea.id, idea.prototype) }
        catch {
          delete idea.prototype.artifact
          delete idea.prototype.test
          idea.prototype.invalid = true
          continue
        }
      }
      if (idea.workType === 'bug-fix' && product && candidates && bindings.some(binding => binding.repository === product.repository))
        idea.bugFixToken = bugFixToken(product, idea)
      if (idea.bugFixToken) idea.workflowChoices = workflowChoices(idea)
      if (idea.workType === 'bug-fix' && !idea.discovery && !idea.prototype)
        idea.bugFixPreview = wantsPreview(idea) || Boolean(entryPoint(approvedEntries(idea)))
      if (idea.prototype && product && bindings.some(binding => binding.repository === product.repository)) {
        idea.candidateFingerprint = candidateFingerprint(product, idea)
        idea.planned = await candidates.planned(product, idea)
        if (idea.prototype.decision?.status === 'approved' && !product.archivedAt) {
          try {
            const { status, phase, pr, commit } = await candidates.handle('candidate-status', product, idea, {})
            if (pr && commit) idea.acceptance = reviews.get({repository:product.repository,ideaId:idea.id,commit,pr})
            if (status !== 'idle') idea.latest = { status, phase, pr }
          } catch { /* Keep history readable while a controller is unavailable. */ }
        }
      }
    }
    const verifierProfiles = await verifiers?.summaries(history.products, bindings)
    for (const product of history.products) {
      product.bugFixEnabled = Boolean(candidates && bindings.some(binding => binding.repository === product.repository))
      delete product.localRelease
      const policy = Object.hasOwn(releasePolicies, product.id) ? releasePolicies[product.id] : undefined
      if (docker && engine && !product.archivedAt && policy?.releaseLocal === true && policy.repository === product.repository &&
          (repositories.includes(product.repository) || bindings.some(binding => binding.repository === product.repository)) &&
          typeof policy.profile === 'string' && isAbsolute(policy.profile)) {
        product.localRelease = { buildEnabled: true }
      }
    }
    return { repositories, docker, ...history, localUpgrade: Boolean(localUpgrade), ...await managed?.authentication(), verifierProfiles, candidateBuild: Boolean(candidates?.enabled) }
  }

  // Polling and the restart health check can overlap on a slow workspace.
  let refresh
  function refreshWorkspace() {
    if (!refresh) refresh = load().finally(() => { refresh = undefined })
    return refresh
  }

  function install(server) {
    server.middlewares.use('/api/v1/studio', async (request, response) => {
      const send = (status, payload) => {
        response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
        response.end(JSON.stringify(payload))
      }
      const port = request.socket.localPort
      if (!hosted && (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(request.headers.host) ||
          !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress))) return send(403, {})
      const uploading = !hosted && request.headers['x-idea-files'] === '1' && request.method === 'POST'
      if (!['/', ''].includes(request.url)) return send(404, {})
      try {
        if (request.method === 'GET') return send(200, await refreshWorkspace())
        if (request.method !== 'POST') return send(405, {})
        if (request.headers.origin !== `${hosted ? 'https' : 'http'}://${request.headers.host}` ||
            request.headers['content-type'] !== 'application/json') return send(403, {})
        const answering = request.headers['x-discovery-answers'] === '1'
        const maxBody = uploading ? 140000000 : answering ? limits.total * 6 + 16384 : discoveryBytes + 16384
        let body = ''
        request.setEncoding('utf8')
        for await (const chunk of request.iterator({ destroyOnReturn: false })) {
          body += chunk
          if (body.length > maxBody || (!uploading && Buffer.byteLength(body) > maxBody)) {
            request.resume()
            return send(413, {})
          }
        }
        let data
        try { data = JSON.parse(body) } catch { return send(400, { error: 'Invalid studio request.' }) }
        if (!uploading && !answering && data?.action !== 'generate-prototype' && Buffer.byteLength(body) > 16384) return send(413, {})
        if (!hosted && data?.action === 'read-design') {
          const state = await read({partial:true})
          const idea = state.ideas.find(item => item.id === data.ideaId)
          if (!idea?.prototype?.design || idea.prototype.digest !== data.digest) return send(409,{error:'Reopen this prototype revision.'})
          validateDraft(idea.id,idea.prototype)
          return send(200,{html:await readDesign(stateRoot,idea,idea.prototype.design)})
        }
        if (answering && data?.action !== 'answer') return send(400, {})
        if (uploading && !['submit-idea','rework','decide-release'].includes(data?.action)) return send(400, {})
        if (!data || !['plan-idea','source-check','connect-account', 'github-workspace', 'register', 'submit-idea', 'discover', ...revisions.keys(), 'answer', 'stop', 'rework', 'approve-files', ...candidateActions, ...verifierActions, ...lifecycleActions, ...releaseActions, ...releaseHandoffActions, 'release-handoff-version-approve', 'candidate-deploy-approve'].includes(data.action)) {
          return send(400, { error: 'Unknown studio action.' })
        }
        if (hosted && ['discover', ...revisions.keys(), 'stop', 'rework','approve-files'].includes(data.action)) {
          return send(403, { error: 'Run or manage local discovery from the development Studio.' })
        }
        if (data.action === 'connect-account') {
          if (!managed) return send(403, { error: 'Account setup is available in local Studio.' })
          managed.signIn(data.provider)
          return send(200, await load())
        }
        if (data.action === 'github-workspace') {
          if (!managed) return send(403, { error: 'GitHub workspace setup is available in local Studio.' })
          const selectedProductId = await managed.add(data)
          return send(200, { ...await load(), selectedProductId })
        }
        const snapshot = managed ? await managed.read({ partial: true }) : undefined
        const productId = data.productId ?? snapshot?.ideas.find(idea => idea.id === data.ideaId)?.productId
        const activeStore = await scope(snapshot, productId)
        const bindings = snapshot?.bindings ?? []
        const bound = product => product && bindings.some(item => item.repository === product.repository)
        if (verifierActions.includes(data.action)) {
          const product = snapshot?.products.find(item => item.id === productId && !item.archivedAt)
          if (!verifiers || !bound(product)) return send(403, { error: 'Verifier settings require a locally connected GitHub workspace.' })
          const verifier = await verifiers.handle(data.action, product.repository, data)
          return send(200, { ...await load(), verifier })
        }
        if (data.action === 'candidate-deploy-approve') {
          const idea = snapshot?.ideas.find(item => item.id === data.ideaId)
          const product = snapshot?.products.find(item => item.id === idea?.productId && !item.archivedAt)
          if (!deployApprovals || !bound(product) || !idea || idea.lifecycle === 'stopped') {
            return send(403, { error: 'Deploy approval requires an active locally connected GitHub workspace.' })
          }
          let candidate = await candidates.handle('candidate-status', product, idea, {})
          if (candidate.status !== 'passed' || candidate.commit !== data.commit || !candidate.baseCommit) {
            return send(409, { error: 'Review the current verified candidate before approving deploy.' })
          }
          const intent = await releaseIntent(product.repository, candidate, { readBase: candidates.releaseFiles(product, idea) })
          if (data.releaseToken !== intent.token) return send(409, { error: 'The deploy plan changed. Review the candidate again.' })
          if (!candidate.pr) {
            candidate = await candidates.handle('candidate-publish', product, idea, { commit: data.commit, approvalKey: data.approvalKey }, undefined, snapshot.ideas)
          }
          if (candidate.updatingBase) return send(200, { ...await load(), candidate })
          const target = { ...await deployApprovals.target(product.repository, candidate), ideaId: idea.id, productId: product.id }
          if (intent.mode !== 'merge') await approvedReleases.approve(target, intent)
          const deployApproval = await deployApprovals.approve(target)
          return send(200, { ...await load(), candidate, deployApproval })
        }
        if (releaseHandoffActions.includes(data.action) || data.action === 'release-handoff-version-approve') {
          const idea = snapshot?.ideas.find(item => item.id === data.ideaId)
          const product = snapshot?.products.find(item => item.id === idea?.productId && !item.archivedAt)
          if (!releaseHandoff || !bound(product) || !idea || idea.lifecycle === 'stopped') {
            return send(403, { error: 'Release handoff requires an active locally connected GitHub workspace.' })
          }
          const candidate = await candidates.handle('candidate-status', product, idea, {})
          const { pr } = candidate
          if (!pr) return send(409, { error: 'Publish the verified draft pull request first.' })
          if (data.action === 'release-handoff-version-approve') {
            const existing = await versionReleases.status(product.repository, pr)
            if (existing) return send(200, { releaseHandoff: existing })
            const plan = await releaseHandoff(product.repository, pr, { action: 'release-handoff-status' })
            const versionRelease = await versionReleases.approve(product.repository, pr, plan, { ...data, ideaId: idea.id, productId: product.id })
            return send(200, { releaseHandoff: versionRelease })
          }
          async function sendHandoff(plan, approved = false) {
            plan = await bugOutcome(stateRoot, idea, plan, data)
            const localDeployment = approved && !plan.external ? await localUpgrade?.consider(product.repository, idea, plan) : undefined
            return send(200, { releaseHandoff: { ...plan, localDeployment } })
          }
          const submittingOutcome = data.action === 'release-handoff-external' &&
            (idea.workType === 'bug-fix' || idea.prototype?.decision?.mode === 'bug-fix')
          if (data.action === 'release-handoff-status' || submittingOutcome) {
            const versionRelease = await versionReleases.status(product.repository, pr)
            if (versionRelease) return sendHandoff(versionRelease, true)
            const approvedRelease = await approvedReleases.status(product.repository, pr)
            if (approvedRelease) return sendHandoff(approvedRelease, true)
          }
          if (submittingOutcome) {
            const current = await releaseHandoff(product.repository, pr, { action:'release-handoff-status' })
            if (current.trigger !== 'external') return sendHandoff(current)
          }
          const plan = await releaseHandoff(product.repository, pr, data)
          if (plan.status === 'waiting-merge' && candidate.status === 'passed' && candidate.baseCommit) {
            const target = await deployApprovals.target(product.repository, candidate)
            const approval = await deployApprovals.status(target)
            const intent = !approval ? await releaseIntent(product.repository, candidate, { readBase: candidates.releaseFiles(product, idea) }) : undefined
            return send(200, { releaseHandoff: { ...plan, candidateCommit: target.commit, mergeBase: target.base,
              deployApproval: approval?.status, releasePlan: intent } })
          }
          return sendHandoff(plan)
        }
        if (candidateActions.includes(data.action)) {
          const idea = snapshot?.ideas.find(item => item.id === data.ideaId)
          const product = snapshot?.products.find(item => item.id === idea?.productId && !item.archivedAt)
          if (!candidates || !bound(product)) {
            return send(403, { error: 'Candidate actions require a locally connected GitHub workspace and a trusted verifier.' })
          }
          if (['acceptance-refresh','acceptance-owner','acceptance-repair'].includes(data.action)) {
            const current = await candidates.handle('candidate-status',product,idea,{})
            if (current.status!=='passed' || !current.pr || idea.lifecycle==='stopped' || idea.prototype?.decision?.status!=='approved')
              return send(409,{error:'A verified and published candidate is required.'})
            const target = {...await deployApprovals.target(product.repository,current),productId:product.id,ideaId:idea.id}
            if ((await deployApprovals.status(target))?.status!=='merged') return send(409,{error:'Merge is pending.'})
            if (data.action==='acceptance-repair') {
              if (updates?.paused || await candidates.planned(product,idea)) return send(409,{error:'A single active Studio candidate is required.'})
              const repair=await reviews.repair(target,data.observation)
              const candidate=await candidates.handle('candidate-start',product,idea,
                {prototypeFingerprint:candidateFingerprint(product,idea),repair,scope:['./']},
                bindings.find(item=>item.repository===product.repository)?.checkout,snapshot.ideas)
              return send(200,{...await load(),candidate})
            }
            if (data.action==='acceptance-owner') await reviews.decide(target,data)
            else await collect(target,true)
            return send(200,await load())
          }
          const candidate = await candidates.handle(data.action, product, idea,
            data.action === 'candidate-start' ? { prototypeFingerprint: data.prototypeFingerprint, reverify: data.reverify, scope: ['./'] } : data,
            bindings.find(item => item.repository === product.repository)?.checkout, snapshot.ideas)
          if (data.action === 'candidate-content') return send(200, candidate)
          if (data.action === 'candidate-review' && candidate.approvalKey && candidate.baseCommit && candidate.commit) {
            const review = await reviewReleasePlan(product.repository, candidate, { readBase: candidates.releaseFiles(product, idea) })
            return send(200, { ...await load(), candidate: review })
          }
          return send(200, { ...await load(), candidate })
        }
        const allowed = [...repositories, ...bindings.map(binding => binding.repository)]
        async function localCheckout(repository) {
          const binding = bindings.find(item => item.repository === repository)
          if (!binding) return checkout
          if (await realpath(binding.checkout) !== binding.checkout) throw new Error('The managed checkout path changed.')
          return binding.checkout
        }
        let submittedId
        let selectedProductId
        let candidate
        let candidateError
        if (lifecycleActions.includes(data.action)) {
          const approved = await activeStore.change(async state => {
            const target = state.ideas.find(item => item.id === data.ideaId)
            if (target?.refinement) throw Error('Wait for the current revision before continuing.')
            if (data.action === 'fix-bug') {
              const product = workspace(state, target?.productId)
              if (!managed || !candidates || !bound(product) || product.id !== productId)
                throw Error('Fix bug requires a connected GitHub workspace.')
              if (target.afterId) {
                const dependency = state.ideas.find(item => item.id === target.afterId && item.productId === product.id)
                if (!implemented(product, dependency, await localUpgrade?.receipt(target.afterId)))
                  throw Error('Waiting for the prerequisite to be implemented.')
              }
              await discoveryFiles(stateRoot, target, product, true)
              approveBugFix(state, target, data.bugFixToken, data.workflows)
              dequeue(product, target.id)
              return { idea: target, product }
            }
            if (data.action === 'generate-prototype') await planningInputs(state,target)
            if (!hosted && target && data.action === 'decide-prototype' && data.decision === 'approve')
              await discoveryFiles(stateRoot,target,workspace(state,target.productId),true)
            if (data.action === 'decide-prototype' && data.decision === 'approve' && target?.prototype?.design)
              await readDesign(stateRoot,target,target.prototype.design)
            lifecycleMutation(state, data)
            if (data.action !== 'decide-prototype' || data.decision !== 'approve') return undefined
            const idea = state.ideas.find(item => item.id === data.ideaId)
            return { idea, product: state.products.find(item => item.id === idea?.productId) }
          })
          const buildScope = ['./']
          if (approved && managed) {
            try {
              if (!bound(approved.product)) {
                throw new Error('Automatic builds require a locally connected GitHub workspace.')
              }
              candidate = await candidates.handle('candidate-start', approved.product, approved.idea, {
                prototypeFingerprint: candidateFingerprint(approved.product, approved.idea), scope: buildScope,
              }, await localCheckout(approved.product.repository), snapshot.ideas)
            } catch (error) {
              candidateError = error.message
            }
          }
        } else if (releaseActions.includes(data.action)) {
          if (hosted || !docker) return send(403, { error: 'The local Docker provider is not enabled.' })
          if (data.action === 'decide-release' && data.candidateCommit !== undefined) {
            const idea = snapshot?.ideas.find(item => item.id === data.ideaId && item.productId === productId)
            const product = snapshot?.products.find(item => item.id === productId && !item.archivedAt)
            if (!idea || !candidates || !bound(product)) return send(403, { error: 'Review a verified workspace candidate first.' })
            const candidate = await candidates.handle('candidate-status', product, idea, {})
            if (candidate.status !== 'passed' || candidate.commit !== data.candidateCommit) {
              return send(409, { error: 'The verified candidate changed. Review the current commit.' })
            }
          }
          await runReleaseAction({ store: activeStore, stateRoot, data, repositories: allowed, engine, releasePolicies,
            checkout: await localCheckout(snapshot?.products.find(item => item.id === productId)?.repository) })
        } else if (data.action === 'register') {
          const repo = data.repository ?? (repositories.length === 1 ? repositories[0] : undefined)
          if (!repositories.includes(repo)) return send(403, { error: 'Choose an allowed Git repository.' })
          if (!text(data.name, 100)) return send(400, { error: 'Enter a product name.' })
          if (!hosted) {
            const path = checkout ?? repo
            const { stdout } = await exec('git', ['-C', path, 'rev-parse', '--show-toplevel'], { timeout: 3000 })
            if (await realpath(stdout.trim()) !== path) return send(400, { error: 'Configure a Git repository root.' })
          }
          selectedProductId = await activeStore.change(state => {
            const name = data.name.trim()
            if (state.products.some(product => product.name.toLowerCase() === name.toLowerCase())) {
              throw new Error('A workspace with that name already exists.')
            }
            const id = randomUUID()
            state.products.push({ id, name, repository: repo, createdAt: new Date().toISOString() })
            return id
          })
        } else if(data.action==='plan-idea'){
          await activeStore.change(state=>planIdea(state,data))
        } else if(data.action==='source-check'){
          if(!scheduler) throw Error('Source checks require local Studio.')
          const current=await activeStore.read()
          const product=workspace(current,data.productId)
          const idea=current.ideas.find(t=>t.id===data.ideaId&&t.productId===product.id)
          if(!idea || idea.lifecycle || !idea.files?.length || !allowed.includes(product.repository)) throw Error('No available sources.')
          await scheduler.check(product,idea,data.weekly===true)
        } else if (data.action === 'submit-idea') {
          if (!text(data.title, 160) || !text(data.description, 4000)) return send(400, { error: 'Enter a title and description.' })
          const draft = { id: randomUUID() }
          if (data.workType === 'bug-fix') {
            checkBugRepository(workspace(snapshot ?? await read(), data.productId), data)
            draft.workType = 'bug-fix'
          }
          submittedId=draft.id
          if(data.schedule && (!scheduler||!data.afterId)) throw Error('Select a prerequisite in local Studio.')
          if (data.files !== undefined) {
            if (hosted) throw new Error('Use local Studio to attach files.')
            const owner = workspace(snapshot ?? await read(), data.productId)
            if (!allowed.includes(owner.repository)) throw new Error('Unknown managed product.')
            await saveFiles(stateRoot, draft, owner, data.files)
          }
          await activeStore.change(state => {
            const product = workspace(state, data.productId)
            if (!allowed.includes(product.repository)) throw new Error('Unknown managed product.')
            if (data.featureId && !product.features?.some(feature => feature.id === data.featureId && !feature.retiredAt)) throw new Error('Choose an active feature in this workspace.')
            state.ideas.push({ ...planningFields(state,data), discoveryLevel:typeof data.discoveryLevel === 'string' && Object.hasOwn(audiences,data.discoveryLevel) ? data.discoveryLevel : 'owner', featureId: data.featureId || undefined, ...draft, productId: data.productId, title: data.title.trim(),
              description: data.description.trim(), createdAt: new Date().toISOString() })
          })
          if(data.schedule){
            const current=await activeStore.read()
            const idea=current.ideas.find(t=>t.id===draft.id)
            await scheduler.save(workspace(current,idea.productId),idea,{waiting:true})
          }
        } else if (data.action === 'approve-files') {
          const current = snapshot ?? await read()
          const proposed = structuredClone(current.ideas.find(item => item.id === data.ideaId))
          if (!proposed) throw Error('Unknown idea')
          approveFiles(proposed,data.submission)
          await validateSubmission(stateRoot,proposed,workspace(current,proposed.productId))
          await activeStore.change(state => {
            const idea = state.ideas.find(item => item.id === data.ideaId)
            if (!idea || !allowed.includes(workspace(state,idea.productId).repository)) throw Error('Unknown idea')
            approveFiles(idea,data.submission)
            if (idea.pendingRework) {
              idea.description = idea.pendingRework.description
              idea.reason = idea.pendingRework.reason
              delete idea.pendingRework
              idea.lifecycle = 'rework'
              if (idea.prototype) {
                idea.prototypeHistory ??= []
                idea.prototypeHistory.push(idea.prototype)
                delete idea.prototype
              }
            }
            delete idea.discovery
            delete idea.answers
          })
        } else if (data.action === 'discover' || revisions.has(data.action)) {
          await load()
          await discover(activeStore, data.ideaId, allowed, localCheckout, undefined, {...data, operation:revisions.get(data.action)})
        } else if (data.action === 'stop' || data.action === 'rework') {
          if (!text(data.reason, 500)) return send(400, { error: 'Describe why the idea needs to change.' })
          if (data.action === 'rework' && !text(data.description, 4000)) return send(400, { error: 'Enter a revised brief.' })
          let draft
          if (data.action === 'rework' && data.files?.length) {
            const current = snapshot ?? await read()
            draft = current.ideas.find(item => item.id === data.ideaId)
            if (!draft || !allowed.includes(workspace(current,draft.productId).repository)) throw Error('Unknown idea')
            draft = structuredClone(draft)
            const owner = workspace(current,draft.productId)
            if (draft.prototype?.decision?.status === 'approved' && await candidates?.planned(owner,draft)) {
              const prior = await candidates.handle('candidate-status',owner,draft,{})
              draft.tasks = prior.run?.tasks.map(task => ({id:task.id, inputs:task.inputs, depends_on:task.dependsOn}))
            }
            if (draft.pendingFiles) throw Error('Review pending files first.')
            const additions = await proposalFiles(stateRoot,draft,owner,data.files)
            await saveFiles(stateRoot,draft,owner,additions)
          }
          await activeStore.change(state => {
            const idea = state.ideas.find(item => item.id === data.ideaId)
            if (!idea) throw new Error('Unknown managed idea.')
            dequeue(workspace(state, idea.productId),idea.id)
            if (idea.refinement) {
              if (data.action !== 'stop') throw Error('Wait for the current revision before reworking this idea.')
              idea.cancellation = idea.refinement.runId
              delete idea.refinement
            }
            if(data.digest && idea.prototype?.digest!==data.digest) throw Error('Refresh the current revision.')
            if (draft) {
              if (idea.pendingFiles || JSON.stringify(idea.sources) !== JSON.stringify(draft.sources)) throw Error('Review current files first.')
              idea.pendingFiles = draft.pendingFiles
              idea.inputImpact = reassessment(draft.tasks ?? [{id:'implement',depends_on:[]}],idea.sources ?? [],draft.pendingFiles)
            }
            idea.history ??= []
            idea.history.push({ submission: draft?.pendingFiles[0].submission, impact: draft && idea.inputImpact, sources: idea.sources, lifecycle: idea.lifecycle, description: idea.description, discovery: idea.discovery,
              additionalInstructions: idea.additionalInstructions, answers: idea.answers ?? [], reason: data.reason.trim(), recordedAt: new Date().toISOString() })
            if (idea.discovery?.status === 'running') {
              idea.cancellation = idea.discovery.runId
              idea.discovery = { ...idea.discovery, status: 'cancelled' }
            }
            if (draft) {
              idea.pendingRework = {description:data.description.trim(), reason:data.reason.trim()}
              return
            }
            idea.lifecycle = data.action === 'stop' ? 'stopped' : 'rework'
            idea.reason = data.reason.trim()
            if (data.action === 'rework') {
              idea.description = data.description.trim()
              delete idea.discovery
              delete idea.answers
              if (idea.prototype) {
                idea.prototypeHistory ??= []
                idea.prototypeHistory.push(idea.prototype)
                delete idea.prototype
              }
            }
          })
        } else {
          await activeStore.change(async state => {
            const idea = state.ideas.find(item => item.id === data.ideaId)
            workspace(state, idea?.productId)
            if (idea?.refinement) throw Error('Wait for the current revision before answering.')
            const questions = idea?.discovery?.result?.questions
            if (idea.lifecycle === 'stopped' || idea.discovery?.status !== 'passed' ||
                idea.discovery.runId !== data.runId || !questions) throw Error('Reopen the current discovery run.')
            const instructions = data.additionalInstructions === undefined ? idea.additionalInstructions ?? '' : data.additionalInstructions
            const error = validate(data.answers, instructions, questions.length)
            if (error) throw Error(error)
            if (idea.answers?.length) {
              if (JSON.stringify(idea.answers) === JSON.stringify(data.answers) &&
                  (idea.additionalInstructions ?? '') === instructions) return
              throw Error('Answers already submitted. Start a new refinement to change them.')
            }
            contextJSON(guidance({ ...idea, answers: data.answers, additionalInstructions: instructions }))
            idea.answers = data.answers
            idea.additionalInstructions = instructions
            await initialPlan(state, idea)
          })
        }
        return send(200, { ...await load(), submittedId, selectedProductId, candidate, candidateError })
      } catch (error) {
        return send(409, { error: error.message || 'The studio could not complete this action.' })
      }
    })
  }
  // Avoid load() here. Dashboard refresh can advance discovery and planning.
  async function inspectWork(verifyFiles = false) {
    const state = await read({partial:true})
    const unavailable=state.unavailableRepositories ?? []
    // Keep inaccessible bindings in the fingerprint. Their history is never replaced
    // with local state. Inspect local jobs even if the corresponding ideas are offline.
    const {jobs,continuing} = candidates ? await candidates.inspectJobs() : {jobs:[],continuing:[]}
    for (const idea of state.ideas) {
      const product = state.products.find(p => p.id === idea.productId)
      if (verifyFiles) await verifyStudioFiles(stateRoot, idea, product)
      if (idea.refinement || idea.discovery?.status === 'running') {
        const independent = await readFile(join(stateRoot, 'discovery', (idea.refinement ?? idea.discovery).runId, 'independent-job'), 'utf8').catch(() => '')
        const list = independent === '1' ? continuing : jobs
        list.push('Discovery · ' + idea.title)
      }
    }
    if (verifyFiles && releaseBusy()) jobs.push('Release in progress')
    const digest = createHash('sha256').update(JSON.stringify(state))
    if (verifyFiles && managed) digest.update(JSON.stringify(await store.read()))
    return { jobs, continuing, unavailable, fingerprint: digest.digest('hex') }
  }
  const releaseBusy = () => [deployApprovals, approvedReleases, versionReleases, reviews].some(service => service?.busy)
  return { inspectWork, releaseBusy, name: 'forgegentic-studio', configureServer: install, configurePreviewServer: install }
}
