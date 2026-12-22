import { workspace } from './studio-lifecycle.mjs'

export function priority(value = 'Normal') {
  if (!['High', 'Normal', 'Low'].includes(value)) throw Error('Choose a valid priority.')
  return value
}

export function planningFields(state, data) {
  const { productId, parentId, afterId } = data
  const find = (id) => state.ideas.find((item) => item.productId === productId && item.id === id)
  const parent = parentId && find(parentId)
  if (
    parentId &&
    (!parent ||
      parent.lifecycle === 'stopped' ||
      !parent.prototype ||
      parent.prototype.digest !== data.parentDigest)
  )
    throw Error('Refresh the parent idea before creating a follow-up.')
  if (afterId && (!parent || !find(afterId) || find(afterId).lifecycle === 'stopped'))
    throw Error('Choose a prerequisite from this workspace.')
  return {
    priority: priority(data.priority),
    ...(parent
      ? {
          parentId,
          parentDigest: parent.prototype.digest,
          parentRevision: parent.prototype.revision,
          afterId: afterId || undefined,
        }
      : {}),
  }
}

export function planIdea(state, data) {
  const product = workspace(state, data.productId)
  const idea = state.ideas.find((item) => item.productId === product.id && item.id === data.ideaId)
  if (!idea || idea.lifecycle === 'stopped' || idea.discovery || idea.prototype)
    throw Error('Refresh the backlog.')
  if (data.priority !== undefined) {
    idea.priority = priority(data.priority)
    return
  }
  const queue = (product.ideaQueue ??= [])
  const index = queue.indexOf(idea.id)
  if (data.move === 'add' && index < 0) queue.push(idea.id)
  else if (data.move === 'remove' && index >= 0) queue.splice(index, 1)
  else {
    const offset = data.move === 'up' ? -1 : data.move === 'down' ? 1 : 0
    if (!offset || index < 0 || !queue[index + offset])
      throw Error('The queue changed. Refresh and try again.')
    queue.splice(index, 1)
    queue.splice(index + offset, 0, idea.id)
  }
}

export function dequeue(product, id) {
  if (product.ideaQueue) product.ideaQueue = product.ideaQueue.filter((item) => item !== id)
}

export function implemented(product, idea, receipt) {
  return Boolean(
    idea?.prototype?.decision?.status === 'approved' &&
    idea.lifecycle !== 'stopped' &&
    ((receipt?.status === 'implemented' &&
      receipt.productId === product.id &&
      receipt.ideaId === idea.id &&
      (!receipt.prototypeDigest || receipt.prototypeDigest === idea.prototype.digest)) ||
      product.releases?.some(
        (item) => item.id === product.environment?.current?.releaseId && item.ideaIds?.includes(idea.id),
      )),
  )
}
