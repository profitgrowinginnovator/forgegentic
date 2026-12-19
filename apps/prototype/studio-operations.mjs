import { randomUUID } from 'node:crypto'
import { stamp } from './studio-lifecycle.mjs'

export function recordObservation(product, deployment, release, status) {
  const environment = product.environment
  if (environment.current?.id !== deployment.id || environment.operation ||
      environment.current.releaseId !== release.id) throw new Error('Environment changed during observation.')
  const at = stamp()
  const source = { productId: product.id, environment: 'local', deploymentId: deployment.id,
    releaseId: release.id, revision: release.revision, imageId: release.imageId, profileSha256: release.profileSha256 }
  const observation = { ...status, ...source, id: randomUUID(), at }
  environment.observations ??= []
  environment.observations.push(observation)
  Object.assign(environment.current, status, { checkedAt: at })
  if (status.healthy === null) return

  const incidents = environment.incidents ??= []
  const related = incidents.filter(item => item.deploymentId === deployment.id)
  if (status.healthy) {
    for (const item of related.filter(item => item.status === 'open')) {
      item.status = 'resolved'
      item.resolvedAt = at
      item.recoveryObservationId = observation.id
    }
    return
  }
  let incident = related.find(item => item.category === status.category)
  if (!incident) {
    incident = { ...source, id: randomUUID(), category: status.category, firstSeen: at, count: 0 }
    incidents.push(incident)
  }
  delete incident.resolvedAt
  delete incident.recoveryObservationId
  incident.status = 'open'
  incident.lastSeen = at
  incident.count++
  incident.observationId = observation.id
  incident.repair = { ...source, id: incident.repair?.id ?? randomUUID(), incidentId: incident.id,
    observationId: observation.id, action: 'escalate', category: status.category }
}
