import { saveFiles } from './studio-files.mjs'
import { recordObservation } from './studio-operations.mjs'
import { isAbsolute } from 'node:path'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import { promisify } from 'node:util'
import { required, stamp, workspace } from './studio-lifecycle.mjs'

const exec = promisify(execFile)
const queues = new Map()
export const releaseActions = [
  'build-release', 'register-release', 'start-test', 'verify-test', 'stop-test', 'decide-release',
  'deploy-release', 'rollback-release', 'resume-deployment', 'check-environment', 'cleanup-environment', 'stop-environment',
]

function registered(product, id) {
  const release = product.releases?.find(item => item.id === id)
  if (!release) throw new Error('Release not found in this workspace.')
  return release
}

function built(release) {
  return release.profileSha256 !== undefined || release.functionalPath !== undefined || release.functionalBody !== undefined
}

async function healthy(provider, productId, deployment, release) {
  let observation
  for (let attempt = 0; attempt < 10; attempt++) {
    observation = await check(provider, productId, deployment, release)
    if (observation.healthy) return observation
    await setTimeout(600)
  }
  return observation
}

async function publish(store, productId, provider, operation, release) {
  let observation, started
  try {
    started = await provider.startContainer({ imageId: release.imageId, productId, id: operation.id, port: release.port })
    observation = await healthy(provider, productId, { ...operation, containerId: started.containerId }, release)
    if (!observation.healthy || (built(release) && !observation.functionalPassed)) throw new Error('The candidate failed its HTTP health check. The current release was left in place.')
    observation.url ??= started.url
  } catch (error) {
    const cleaned = await provider.stopContainer({ productId, id: operation.id, imageId: release.imageId, containerId: started?.containerId }).then(() => true, () => false)
    await store.change(state => {
      const product = workspace(state, productId)
      const { environment } = product
      if (environment.operation?.id !== operation.id) return
      environment.history.push({ ...operation, observation, outcome: 'failed', detail: error.message, at: stamp() })
      delete environment.operation
      const saved = registered(product, release.id)
      if (operation.type === 'deploy' && saved.approval?.id === operation.approvalId) saved.approval.status = 'used'
      if (!cleaned) (product.cleanup ??= []).push(operation.id)
    })
    throw error
  }
  const previous = await store.change(state => {
    const product = workspace(state, productId)
    const { environment } = product
    if (environment.operation?.id !== operation.id || (environment.current?.id ?? null) !== operation.expected) {
      throw new Error('The recorded environment changed during deployment.')
    }
    const saved = registered(product, release.id)
    if (saved.imageId !== operation.imageId || saved.profileSha256 !== operation.profileSha256 ||
        (operation.type === 'deploy' && (saved.approval?.id !== operation.approvalId ||
          saved.approval.status !== 'approved' || saved.verification?.id !== saved.approval.verificationId ||
          product.test?.id !== saved.approval.testId))) throw new Error('Release evidence changed.')
    if (operation.type === 'deploy') saved.approval.status = 'used'
    const old = environment.current
    environment.current = { ...observation, id: operation.id, releaseId: release.id, url: observation.url, healthy: true, checkedAt: stamp() }
    environment.previous = old?.releaseId
    for (const incident of environment.incidents ?? []) {
      if (incident.deploymentId === old?.id && incident.status === 'open') {
        incident.status = 'resolved'
        incident.resolvedAt = stamp()
        incident.recovery = { operationId: operation.id, releaseId: release.id, observation }
      }
    }
    environment.history.push({ ...operation, observation, outcome: 'healthy', from: old?.releaseId, at: stamp() })
    delete environment.operation
    if (old) (product.cleanup ??= []).push(old.id)
    return old
  })
  if (previous) {
    try {
      const saved = workspace(await store.read(), productId)
      if (saved.environment.current?.id !== operation.id || !saved.cleanup.includes(previous.id)) return
      await provider.stopContainer({ productId, id: previous.id, containerId: previous.containerId,
        imageId: registered(saved, previous.releaseId).imageId })
      await store.change(state => {
        const product = workspace(state, productId)
        product.cleanup = product.cleanup.filter(id => id !== previous.id)
      })
    } catch {
      // The verified replacement is active. Settings retain the old owned container for explicit cleanup.
    }
  }
}

export async function runReleaseAction(options) {
  const key = options.data.productId
  const pending = queues.get(key) ?? Promise.resolve()
  const next = pending.catch(() => {}).then(() => execute(options))
  queues.set(key, next)
  try {
    return await next
  } finally {
    if (queues.get(key) === next) queues.delete(key)
  }
}

function check(provider, productId, deployment, release) {
  return provider.containerStatus({ productId, id: deployment.id, containerId: deployment.containerId,
    imageId: release.imageId, port: release.port, healthPath: release.healthPath,
    functionalPath: release.functionalPath, functionalBody: release.functionalBody })
}

async function execute({ store, stateRoot, data, repositories, checkout, engine, releasePolicies = {} }) {
  const { productId, action } = data
  if (!releaseActions.includes(action)) throw new Error('Unknown release action.')
  const provider = await import('./studio-docker.mjs')
  const product = workspace(await store.read(), productId)
  if (!repositories.includes(product.repository)) throw new Error('This repository is outside the operator allowlist.')
  const assertCurrent = async () => {
    const saved = workspace(await store.read(), productId)
    if (saved.environment?.operation || saved.environment?.current?.id !== product.environment?.current?.id ||
        saved.test?.id !== product.test?.id) throw new Error('Workspace deployment changed.')
  }
  const change = mutation => store.change(state => mutation(workspace(state, productId)))

  if (product.environment?.operation && action !== 'resume-deployment') throw new Error('Resolve the pending deployment first.')
  const policy = Object.hasOwn(releasePolicies, productId) ? releasePolicies[productId] : undefined
  const enabled = policy?.repository === product.repository && policy?.releaseLocal === true
  if (action === 'build-release' || action === 'register-release') {
    const version = required(data.version, 80, 'Enter a release version.')
    let artifact
    const fields = ['action', 'productId', 'revision', 'version', 'featureIds', 'ideaIds']
    if (action === 'register-release') fields.push('image', 'port', 'healthPath')
    if (Object.keys(data).some(key => !fields.includes(key))) throw new Error('Unexpected release input.')
    if (action === 'build-release' || policy?.profile !== undefined) {
      if (!enabled || !engine || typeof policy.profile !== 'string' || !isAbsolute(policy.profile)) {
        throw new Error('A controller-approved local build profile is required.')
      }
      const revision = required(data.revision, 64, 'Expected an accepted revision.')
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)) throw new Error('Full commit required.')
      try {
        const { stdout } = await exec(engine, ['release', 'build-local', checkout ?? product.repository, revision, policy.profile],
          { timeout: 300000, maxBuffer: 4194304 })
        artifact = JSON.parse(stdout)
      } catch {
        // execFile errors include controller paths and build output.
        throw new Error('The local build failed. Check the accepted commit and operator profile.')
      }
      if (artifact.revision !== revision || !/^sha256:[a-f0-9]{64}$/.test(artifact.image_id) ||
          !artifact.contract?.functional_path || !artifact.contract.functional_body || !/^[a-f0-9]{64}$/.test(artifact.profile_sha256)) throw new Error('Invalid build provenance.')
    }
    const image = required(artifact ? artifact.image_id : data.image, 255, 'Enter the name or ID of a local image.')
    const revision = required(data.revision, 64, 'Enter the full Git revision.')
    const port = Number(artifact ? artifact.contract.port : data.port)
    const healthPath = required(artifact ? artifact.contract.health_path : data.healthPath, 150, 'Enter the HTTP health path.')
    if (!/^[a-f0-9]{40}([a-f0-9]{24})?$/.test(revision) || !Number.isInteger(port) || port < 1 || port > 65535 ||
        !/^\/[a-zA-Z0-9/_-]*$/.test(healthPath) || healthPath.includes('//')) throw new Error('Use a full Git SHA, TCP port and local HTTP path.')
    const resolved = await exec('git', ['--no-replace-objects', '-C', checkout ?? product.repository, 'rev-parse', '--verify', revision + '^{commit}'], { timeout: 3000 })
    if (resolved.stdout.trim() !== revision) throw new Error('Expected the full commit object ID.')
    const inspected = await provider.inspectImage(image, revision)
    if (!inspected || (artifact && inspected.imageId !== artifact.image_id)) throw new Error('The local image is missing or its source revision label does not match.')
    const { imageId } = inspected
    await store.change(state => {
      const saved = workspace(state, productId)
      saved.releases ??= []
      if (saved.releases.some(item => item.version === version)) throw new Error('That release version already exists.')
      const featureIds = Array.isArray(data.featureIds) ? [...new Set(data.featureIds)] : []
      if (featureIds.some(id => !saved.features?.some(feature => feature.id === id && !feature.retiredAt))) throw new Error('Release contains an unknown or retired feature.')
      const ideaIds = Array.isArray(data.ideaIds) ? [...new Set(data.ideaIds)] : []
      if (ideaIds.some(id => !state.ideas.some(idea => idea.id === id && idea.productId === productId && idea.lifecycle !== 'stopped'))) {
        throw new Error('Release contains an unknown or stopped work item.')
      }
      saved.releases.push({ id: randomUUID(), version, imageId, revision, port, healthPath, featureIds, ideaIds, at: stamp(),
        profileSha256: artifact?.profile_sha256, functionalPath: artifact?.contract.functional_path, functionalBody: artifact?.contract.functional_body })
    })
    return
  }

  if (action === 'start-test') {
    const release = registered(product, data.releaseId)
    if (product.test && product.test.releaseId !== release.id) throw new Error('Stop the current test build first.')
    const test = product.test ?? { id: randomUUID(), releaseId: release.id, status: 'starting' }
    await change(saved => {
      saved.test = { ...test, status: 'starting' }
      const current = registered(saved, release.id)
      delete current.verification
      if (current.approval?.status === 'approved') delete current.approval
    })
    try {
      const started = await provider.startContainer({ imageId: release.imageId, productId, id: test.id, port: release.port })
      const evidence = await healthy(provider, productId, { ...test, containerId: started.containerId }, release)
      await change(saved => { saved.test = { ...test, ...evidence, containerId: started.containerId, url: started.url, status: 'running', healthy: evidence.healthy, checkedAt: stamp() } })
    } catch (error) {
      await change(saved => { saved.test.status = 'failed'; saved.test.error = error.message })
      throw error
    }
    return
  }
  if (action === 'stop-test') {
    if (!product.test) return
    await assertCurrent()
    await provider.stopContainer({ productId, id: product.test.id, containerId: product.test.containerId, imageId: registered(product, product.test.releaseId).imageId })
    await change(saved => { delete saved.test })
    return
  }
  if (action === 'verify-test' || action === 'decide-release') {
    const release = registered(product, data.releaseId)
    const test = product.test
    if (action === 'decide-release' && data.candidateCommit !== undefined && data.candidateCommit !== release.revision) {
      throw new Error('The release revision no longer matches the reviewed candidate.')
    }
    if (action === 'decide-release' && (data.expected ?? null) !== (product.environment?.current?.id ?? null)) {
      throw new Error('The destination changed. Review the current environment again.')
    }
    if (action === 'decide-release' && data.decision === 'approve' && release.approval?.status === 'changes-requested') {
      throw new Error('Register a revised image and version before requesting another approval.')
    }
    if (action === 'decide-release' && data.decision === 'request-changes') {
      const feedback = required(data.feedback, 500, 'Describe what needs to change.')
      const draft = {id:randomUUID()}
      if (data.files?.length) await saveFiles(stateRoot,draft,product,data.files)
      await store.change(state=>{
        const saved=workspace(state,productId)
        const target=registered(saved,release.id)
        if ((saved.environment?.current?.id??null)!==(data.expected??null)) throw Error('Deployment changed.')
        if(draft.sources)state.ideas.push({...draft,productId,title:'Revise release '+release.version,
          description:feedback,createdAt:stamp(),releaseId:release.id})
        target.approval={status:'changes-requested',feedback,at:stamp(),ideaId:draft.sources?draft.id:undefined}
      })
      return
    }
    if (!test || test.releaseId !== release.id || test.status !== 'running') throw new Error('Start the matching test build first.')
    const evidence = await check(provider, productId, test, release)
    await change(saved => {
      saved.test = { ...test, ...evidence, checkedAt: stamp() }
      const current = registered(saved, release.id)
      if (!evidence.healthy || action === 'verify-test') {
        delete current.verification
        if (current.approval?.status === 'approved') delete current.approval
      }
      if (action === 'verify-test' && evidence.healthy) current.verification = { id: randomUUID(), evidence, profileSha256: release.profileSha256, at: stamp(), testId: test.id, imageId: release.imageId }
      if (action === 'decide-release' && data.decision === 'approve' && evidence.healthy && current.verification?.testId === test.id) {
        current.approval = { status: 'approved', id: randomUUID(), profileSha256: release.profileSha256, verificationId: current.verification.id, at: stamp(), testId: test.id, imageId: release.imageId, expected: saved.environment?.current?.id ?? null }
      }
    })
    if (!evidence.healthy) throw new Error('The test environment did not pass its HTTP health check.')
    if (action === 'decide-release' && (data.decision !== 'approve' || release.verification?.testId !== test.id)) throw new Error('Verify the current test build before approving deployment.')
    return
  }

  const environment = product.environment
  if (action === 'cleanup-environment') {
    for (const id of product.cleanup ?? []) {
      if ([environment?.current?.id, product.test?.id].includes(id)) throw new Error('Still in use.')
      const entry = environment?.history.find(item => item.id === id)
      if (!entry) throw new Error('Missing cleanup evidence.')
      await assertCurrent()
      await provider.stopContainer({ productId, id, imageId: registered(product, entry.releaseId).imageId,
        containerId: entry.observation?.containerId })
      await change(saved => { saved.cleanup = saved.cleanup.filter(item => item !== id) })
    }
    return
  }
  if (action === 'check-environment' || action === 'stop-environment') {
    if (!environment?.current) return
    const current = environment.current
    const release = registered(product, current.releaseId)
    if (action === 'check-environment') {
      const status = await check(provider, productId, current, release).catch(() =>
        ({ healthy: null, category: 'monitor-unavailable' }))
      await change(saved => recordObservation(saved, current, release, status))
    } else {
      if (data.expected !== undefined && data.expected !== current.id) throw new Error('Confirm the current deployment.')
      await assertCurrent()
      await provider.stopContainer({ productId, id: current.id, imageId: release.imageId, containerId: current.containerId })
      await change(saved => {
        if (saved.environment.current?.id !== current.id) throw new Error('Deployment changed.')
        saved.environment.history.push({ type: 'stop', releaseId: release.id, at: stamp(), outcome: 'stopped' })
        delete saved.environment.current
      })
    }
    return
  }
  const pending = environment?.operation
  if (action === 'resume-deployment' && !pending) throw new Error('There is no pending deployment.')
  const expected = environment?.current?.id ?? null
  if (((pending ?? data).expected ?? null) !== expected) throw new Error('The destination changed.')
  const rollback = pending ? pending.type === 'rollback' : action === 'rollback-release'
  const release = registered(product, (pending ?? data).releaseId)
  const strict = built(release)
  if (strict && !enabled) throw new Error('Local release policy required for this workspace.')
  if (!strict && (pending?.profileSha256 !== undefined || release.approval?.profileSha256 !== undefined ||
      release.verification?.profileSha256 !== undefined || (pending?.imageId && pending.imageId !== release.imageId))) {
    throw new Error('Manual release evidence does not match.')
  }
  if (strict && (!release.profileSha256 || !release.functionalPath || !release.functionalBody ||
      (pending && (pending.imageId !== release.imageId || pending.profileSha256 !== release.profileSha256)))) {
    throw new Error('An operator-built artifact with functional evidence is required.')
  }
  const target = await provider.inspectImage(release.imageId, release.revision)
  if (target?.imageId !== release.imageId) throw new Error('The exact target image is unavailable.')
  let reason
  if (rollback) {
    reason = required((pending ?? data).reason, 500, 'Enter the reason for rolling back.')
    if (!expected || release.id !== environment.previous || (strict && (policy.rollbackImageId !== release.imageId ||
        !environment.history.some(item => item.releaseId === release.id && item.outcome === 'healthy' &&
          item.imageId === release.imageId && item.profileSha256 === release.profileSha256 && item.observation?.functionalPassed)))) {
      throw new Error('Rollback requires the authorized known healthy previous image.')
    }
  } else {
    if (release.featureIds.some(id => product.features?.some(feature => feature.id === id && feature.retiredAt))) {
      throw new Error('Register a release that excludes the retired feature before deploying.')
    }
    if (release.id === environment?.current?.releaseId) throw new Error('This release is already running.')
    const approval = release.approval
    const verification = release.verification
    if (strict && (!approval?.id || !verification?.id || approval.profileSha256 !== release.profileSha256 ||
        !verification.evidence?.functionalPassed || !verification.evidence.healthy ||
        verification.evidence.imageId !== release.imageId || !product.test?.containerId ||
        verification.imageId !== release.imageId ||
        verification.profileSha256 !== release.profileSha256 || verification.testId !== product.test?.id ||
        verification.evidence.containerId !== product.test?.containerId || approval.verificationId !== verification.id)) {
      throw new Error('The approved functional verification no longer matches this artifact.')
    }
    if (product.test?.releaseId !== release.id || product.test.status !== 'running' ||
        (pending && pending.approvalId !== approval?.id) || approval?.status !== 'approved' || approval.expected !== expected ||
        approval.imageId !== release.imageId || approval.testId !== product.test?.id) throw new Error('A fresh approval for this test build and running release is required.')
    const evidence = await check(provider, productId, product.test, release)
    if (!evidence.healthy || (strict && !evidence.functionalPassed)) throw new Error('The approved test build is no longer healthy.')
  }
  const operation = pending ? { ...pending, imageId: release.imageId } : { imageId: release.imageId, revision: release.revision, profileSha256: release.profileSha256,
    approvalId: rollback ? undefined : release.approval.id, decidedAt: stamp(),
    incidents: environment?.incidents?.filter(item => item.status === 'open' && item.deploymentId === expected)
      .map(item => ({ id: item.id, observationId: item.observationId })),
    id: randomUUID(), type: rollback ? 'rollback' : 'deploy', expected, releaseId: release.id, reason }
  await change(saved => {
    saved.environment ??= { history: [] }
    if ((saved.environment.current?.id ?? null) !== expected || saved.environment.operation?.id !== pending?.id) {
      throw new Error('The destination changed.')
    }
    const candidate = registered(saved, release.id)
    if (!rollback && (candidate.approval?.id !== operation.approvalId || candidate.approval.status !== 'approved' ||
        saved.test?.id !== candidate.approval.testId)) throw new Error('Approval changed.')
    saved.environment.operation = operation
  })
  return publish(store, productId, provider, operation, release)
}
