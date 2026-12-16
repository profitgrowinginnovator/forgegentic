import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import { promisify } from 'node:util'
import { changeStudio, readStudio } from './product-store.mjs'
import { required, stamp, workspace } from './studio-lifecycle.mjs'

const exec = promisify(execFile)
const inFlight = new Set()
export const releaseActions = [
  'register-release', 'start-test', 'verify-test', 'stop-test', 'decide-release',
  'deploy-release', 'rollback-release', 'resume-deployment', 'check-environment', 'cleanup-environment', 'stop-environment',
]

function registered(product, id) {
  const release = product.releases?.find(item => item.id === id)
  if (!release) throw new Error('Release not found in this workspace.')
  return release
}

async function healthy(provider, productId, deployment, release) {
  const options = { productId, id: deployment.id, port: release.port, healthPath: release.healthPath }
  let observation
  for (let attempt = 0; attempt < 10; attempt++) {
    observation = await provider.containerStatus(options)
    if (observation.healthy) return observation
    await setTimeout(600)
  }
  return observation
}

async function publish(stateRoot, productId, provider, operation, release) {
  let observation
  try {
    const started = await provider.startContainer({ imageId: release.imageId, productId, id: operation.id, port: release.port })
    observation = await healthy(provider, productId, operation, release)
    if (!observation.healthy) throw new Error('The candidate failed its HTTP health check. The current release was left in place.')
    observation.url ??= started.url
  } catch (error) {
    const cleaned = await provider.stopContainer({ productId, id: operation.id }).then(() => true, () => false)
    await changeStudio(stateRoot, state => {
      const product = workspace(state, productId)
      const { environment } = product
      if (environment.operation?.id !== operation.id) return
      environment.history.push({ ...operation, outcome: 'failed', detail: error.message, at: stamp() })
      delete environment.operation
      if (!cleaned) (product.cleanup ??= []).push(operation.id)
    })
    throw error
  }
  const previous = await changeStudio(stateRoot, state => {
    const product = workspace(state, productId)
    const { environment } = product
    if (environment.operation?.id !== operation.id || (environment.current?.id ?? null) !== operation.expected) {
      throw new Error('The recorded environment changed during deployment.')
    }
    const old = environment.current
    environment.current = { id: operation.id, releaseId: release.id, url: observation.url, healthy: true, checkedAt: stamp() }
    environment.previous = old?.releaseId
    environment.history.push({ ...operation, outcome: 'healthy', from: old?.releaseId, at: stamp() })
    delete environment.operation
    if (old) (product.cleanup ??= []).push(old.id)
    return old
  })
  if (previous) {
    try {
      await provider.stopContainer({ productId, id: previous.id })
      await changeStudio(stateRoot, state => {
        const product = workspace(state, productId)
        product.cleanup = product.cleanup.filter(id => id !== previous.id)
      })
    } catch {
      // The verified replacement is active. Settings retain the old owned container for explicit cleanup.
    }
  }
}

export async function runReleaseAction({ stateRoot, data, repositories }) {
  const { productId, action } = data
  if (inFlight.has(productId)) throw new Error('A release operation is already running for this workspace.')
  inFlight.add(productId)
  try {
    const provider = await import('./studio-docker.mjs')
    const product = workspace(await readStudio(stateRoot), productId)
    if (!repositories.includes(product.repository)) throw new Error('This repository is outside the operator allowlist.')
    const change = mutation => changeStudio(stateRoot, state => mutation(workspace(state, productId)))

    if (action === 'register-release') {
      const version = required(data.version, 80, 'Enter a release version.')
      const image = required(data.image, 255, 'Enter the name or ID of a local image.')
      const revision = required(data.revision, 64, 'Enter the full Git revision.')
      const port = Number(data.port)
      const healthPath = required(data.healthPath, 150, 'Enter the HTTP health path.')
      if (!/^[a-f0-9]{40}$/.test(revision) || !Number.isInteger(port) || port < 1 || port > 65535 ||
          !/^\/[a-zA-Z0-9/_-]*$/.test(healthPath) || healthPath.includes('//')) throw new Error('Use a full Git SHA, TCP port and local HTTP path.')
      await exec('git', ['-C', product.repository, 'cat-file', '-e', `${revision}^{commit}`], { timeout: 3000 })
      const inspected = await provider.inspectImage(image, revision)
      if (!inspected) throw new Error('The local image is missing or its source revision label does not match.')
      const { imageId } = inspected
      await changeStudio(stateRoot, state => {
        const saved = workspace(state, productId)
        saved.releases ??= []
        if (saved.releases.some(item => item.version === version)) throw new Error('That release version already exists.')
        const featureIds = Array.isArray(data.featureIds) ? [...new Set(data.featureIds)] : []
        if (featureIds.some(id => !saved.features?.some(feature => feature.id === id && !feature.retiredAt))) throw new Error('Release contains an unknown or retired feature.')
        const ideaIds = Array.isArray(data.ideaIds) ? [...new Set(data.ideaIds)] : []
        if (ideaIds.some(id => !state.ideas.some(idea => idea.id === id && idea.productId === productId && idea.lifecycle !== 'stopped'))) {
          throw new Error('Release contains an unknown or stopped work item.')
        }
        saved.releases.push({ id: randomUUID(), version, imageId, revision, port, healthPath, featureIds, ideaIds, at: stamp() })
      })
      return
    }

    if (action === 'start-test') {
      const release = registered(product, data.releaseId)
      if (product.test && product.test.releaseId !== release.id) throw new Error('Stop the current test build first.')
      const test = product.test ?? { id: randomUUID(), releaseId: release.id, status: 'starting' }
      await change(saved => { saved.test = { ...test, status: 'starting' } })
      try {
        const started = await provider.startContainer({ imageId: release.imageId, productId, id: test.id, port: release.port })
        const evidence = await healthy(provider, productId, test, release)
        await change(saved => { saved.test = { ...test, url: started.url, status: 'running', healthy: evidence.healthy, checkedAt: stamp() } })
      } catch (error) {
        await change(saved => { saved.test.status = 'failed'; saved.test.error = error.message })
        throw error
      }
      return
    }
    if (action === 'stop-test') {
      if (!product.test) return
      await provider.stopContainer({ productId, id: product.test.id })
      await change(saved => { delete saved.test })
      return
    }
    if (action === 'verify-test' || action === 'decide-release') {
      const release = registered(product, data.releaseId)
      const test = product.test
      if (action === 'decide-release' && (data.expected ?? null) !== (product.environment?.current?.id ?? null)) {
        throw new Error('The destination changed. Review the current environment again.')
      }
      if (action === 'decide-release' && data.decision === 'approve' && release.approval?.status === 'changes-requested') {
        throw new Error('Register a revised image and version before requesting another approval.')
      }
      if (action === 'decide-release' && data.decision === 'request-changes') {
        const feedback = required(data.feedback, 500, 'Describe what needs to change.')
        await change(saved => { registered(saved, release.id).approval = { status: 'changes-requested', feedback, at: stamp() } })
        return
      }
      if (!test || test.releaseId !== release.id || test.status !== 'running') throw new Error('Start the matching test build first.')
      const evidence = await provider.containerStatus({ productId, id: test.id, port: release.port, healthPath: release.healthPath })
      await change(saved => {
        saved.test = { ...test, ...evidence, checkedAt: stamp() }
        const current = registered(saved, release.id)
        if (action === 'verify-test' && evidence.healthy) current.verification = { at: stamp(), testId: test.id, imageId: release.imageId }
        if (action === 'decide-release' && data.decision === 'approve' && evidence.healthy && current.verification?.testId === test.id) {
          current.approval = { status: 'approved', at: stamp(), testId: test.id, imageId: release.imageId, expected: saved.environment?.current?.id ?? null }
        }
      })
      if (!evidence.healthy) throw new Error('The test environment did not pass its HTTP health check.')
      if (action === 'decide-release' && (data.decision !== 'approve' || release.verification?.testId !== test.id)) throw new Error('Verify the current test build before approving deployment.')
      return
    }

    const environment = product.environment
    if (action === 'cleanup-environment') {
      for (const id of product.cleanup ?? []) {
        await provider.stopContainer({ productId, id })
        await change(saved => { saved.cleanup = saved.cleanup.filter(item => item !== id) })
      }
      return
    }
    if (action === 'check-environment' || action === 'stop-environment') {
      if (environment?.operation) throw new Error('Resolve the pending deployment first.')
      if (!environment?.current) return
      const current = environment.current
      const release = registered(product, current.releaseId)
      if (action === 'check-environment') {
        const status = await provider.containerStatus({ productId, id: current.id, port: release.port, healthPath: release.healthPath })
        await change(saved => { Object.assign(saved.environment.current, status, { checkedAt: stamp() }) })
      } else {
        await provider.stopContainer({ productId, id: current.id })
        await change(saved => {
          saved.environment.history.push({ type: 'stop', releaseId: release.id, at: stamp(), outcome: 'stopped' })
          delete saved.environment.current
        })
      }
      return
    }
    if (action === 'resume-deployment') {
      if (!environment?.operation) throw new Error('There is no pending deployment.')
      return publish(stateRoot, productId, provider, environment.operation, registered(product, environment.operation.releaseId))
    }
    if (environment?.operation) throw new Error('Resume or resolve the pending deployment first.')
    const expected = environment?.current?.id ?? null
    if ((data.expected ?? null) !== expected) throw new Error('The destination changed. Review the current environment again.')
    const rollback = action === 'rollback-release'
    if (rollback && (!expected || data.releaseId !== environment.previous)) throw new Error('Choose the previous release shown for this environment.')
    const release = registered(product, data.releaseId)
    let reason
    if (rollback) reason = required(data.reason, 500, 'Enter the reason for rolling back.')
    else {
      if (release.featureIds.some(id => product.features?.some(feature => feature.id === id && feature.retiredAt))) {
        throw new Error('Register a release that excludes the retired feature before deploying.')
      }
      if (release.id === environment?.current?.releaseId) throw new Error('This release is already running.')
      const approval = release.approval
      if (approval?.status !== 'approved' || approval.expected !== expected ||
          approval.imageId !== release.imageId || approval.testId !== product.test?.id) throw new Error('A fresh approval for this test build and running release is required.')
      const evidence = await provider.containerStatus({ productId, id: product.test.id, port: release.port, healthPath: release.healthPath })
      if (!evidence.healthy) throw new Error('The approved test build is no longer healthy.')
    }
    const operation = { id: randomUUID(), type: rollback ? 'rollback' : 'deploy', expected, releaseId: release.id, reason }
    await change(saved => {
      saved.environment ??= { history: [] }
      saved.environment.operation = operation
    })
    return publish(stateRoot, productId, provider, operation, release)
  } finally {
    inFlight.delete(productId)
  }
}
