import type { Adapter } from './evaluate'

export const evaluateHttp: Adapter = async request => {
  const response = await fetch('/api/v1/evaluate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal: AbortSignal.timeout(5000),
  })
  if (response.status !== 200 && response.status !== 400) {
    throw new Error('Evaluator unavailable')
  }
  return response.json()
}
