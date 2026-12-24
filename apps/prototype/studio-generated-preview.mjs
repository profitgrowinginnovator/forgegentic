import { checkScreens } from './studio-screen-model.mjs'
import { createHash } from 'node:crypto'

const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export function freezePreview({ ideaId, revision, specSha256, html, designSha256 }) {
  if (typeof ideaId !== 'string' || !ideaId.trim() || !Number.isSafeInteger(revision) || revision < 1 ||
      typeof specSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(specSha256)) throw new Error('Invalid preview identity.')
  if (html !== undefined && (typeof html !== 'string' || !html.trim() || Buffer.byteLength(html) > 1048576))
    throw new Error('Invalid preview document.')
  if (designSha256 !== undefined && (html !== undefined || !/^[a-f0-9]{64}$/.test(designSha256))) throw Error('Invalid design digest.')
  const kind = designSha256 ? 'design' : html === undefined ? 'requirements' : 'html'
  const digest = hash([ideaId, revision, specSha256, kind, designSha256 ? [['design.html',designSha256]] : html === undefined ? [] : [['index.html', html]]])
  return Object.freeze({ ideaId, revision, specSha256, kind, digest, ...(designSha256 ? {designSha256} : {}), ...(html === undefined ? {} : { html }) })
}

export function verifyPreview(artifact, identity) {
  try {
    const expected = freezePreview({ ...identity, html: artifact.html })
    return Object.keys(expected).length === Object.keys(artifact).length &&
      Object.entries(expected).every(([key, value]) => artifact[key] === value)
  } catch { return false }
}

export function generatePreview(ideaId, draft) {
  const specSha256 = hash(draft)
  if (draft.design || draft.screens !== undefined) {
    if (draft.screens !== undefined) checkScreens(draft.screens)
    return freezePreview({ ideaId, revision: draft.revision, specSha256, designSha256:draft.design?.sha256 })
  }
  if (draft.source === 'bug-fix') return freezePreview({ ideaId, revision: draft.revision, specSha256 })
  const brief = draft.title + ' ' + draft.brief
  if (/\b(API[- ]only|backend[- ]only)\b/i.test(brief))
    return freezePreview({ ideaId, revision: draft.revision, specSha256 })

  // Bounded resource transactions share the same synthetic input semantics.
  const scenario = [
    [/\b(stock|inventory|shipment)\b/i, 'Record a stock movement', 'Product', 'Canvas tote', 'Units to ship', 'Record shipment', 'Shipment recorded', 'Insufficient stock'],
    [/\b(bookings?|reservations?|tickets?)\b/i, 'Book places', 'Event', 'Studio tour', 'Places', 'Reserve', 'Reservation recorded', 'Not enough places'],
    [/\b(allocate|allocation|quota)\b/i, 'Allocate capacity', 'Resource', 'Sample project', 'Units', 'Allocate', 'Allocation recorded', 'Quota exceeded'],
  ].find(([pattern]) => pattern.test(brief))
  if (!scenario) return freezePreview({ ideaId, revision: draft.revision, specSha256 })
  const [, heading, label, sample, quantity, action, success, failure] = scenario
  const script = `
      let remaining = 8
      document.querySelector('#ship').onclick = () => {
        const units = document.querySelector('#quantity').valueAsNumber
        if (!Number.isSafeInteger(units) || units < 1) return
        const accepted = units <= remaining
        if (accepted) remaining -= units
        document.querySelector('#result').textContent = (accepted ? '${success}. ' : '${failure}. ') + remaining + ' units available'
        parent.postMessage({ spec: '${specSha256}', units }, '*')
      }
    `
  const pin = createHash('sha256').update(script).digest('base64')
  const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${pin}'; base-uri 'none'; form-action 'none'">
    <h3>${heading}</h3>
    <label>${label} <input readonly value="${sample}"></label>
    <label>${quantity} <input type="number" min="1" value="2" id="quantity"></label>
    <button id="ship">${action}</button><p role="status" id="result">8 units available</p>
    <script>${script}</script>`
  return freezePreview({ ideaId, revision: draft.revision, specSha256, html })
}

export function validateDraft(ideaId, prototype) {
  const { artifact, digest, test, decision, ...draft } = prototype
  if (!artifact && digest === hash(draft)) return
  const expected = generatePreview(ideaId, draft)
  if (digest !== expected.digest || !verifyPreview(artifact, expected))
    throw new Error('Preview changed. Restore the frozen revision or regenerate and retest.')
}

export function validateShipments(units) {
  let remaining = 8, shipped = false, rejected = false
  if (!Array.isArray(units) || units.length > 100) throw new Error('Invalid walkthrough.')
  for (const count of units) {
    if (!Number.isSafeInteger(count) || count < 1) throw new Error('Invalid quantity.')
    if (count > remaining) rejected = true
    else { shipped = true; remaining -= count }
  }
  if (!shipped || !rejected) throw new Error('Try a valid quantity and one exceeding the remaining capacity.')
}
