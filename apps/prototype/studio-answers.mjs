// Shared by the Studio form and the request handler.
export const limits = { answer: 32768, instructions: 32768, total: 262144, context: 98304 }
export const bytes = value => new TextEncoder().encode(value).length

export function validate(answers, instructions, count) {
  if (!Array.isArray(answers) || !count || answers.length !== count ||
      typeof instructions !== 'string') return 'Check the questions and instructions and try again.'
  let total = 0
  for (const [index, value] of [...answers, instructions].entries()) {
    const optional = index === count
    const name = optional ? 'Additional instructions' : 'Answer ' + (index + 1)
    const limit = optional ? limits.instructions : limits.answer
    if (typeof value !== 'string' || (!optional && !value.trim())) return name + ' is required.'
    const size = bytes(value)
    if (size > limit) return name + ': ' + size + ' bytes. Reduce to ' + limit + ' bytes.'
    total += size
  }
  if (total > limits.total) return total + ' bytes combined. Reduce to ' + limits.total + ' bytes.'
  return ''
}

export function contextJSON(value) {
  const json = JSON.stringify(value)
  if (bytes(json) > limits.context)
    throw RangeError('Model context needs ' + bytes(json) + ' bytes. Shorten discovery inputs to fit ' + limits.context + ' bytes before continuing.')
  return json
}

export function guidance(idea) {
  const rounds = new Map()
  for (const entry of [...(idea.history ?? []), idea]) {
    if (!entry.answers?.length) continue
    const questions = entry.discovery?.result?.questions
    const runId = entry.discovery?.runId
    if (!runId || questions?.length !== entry.answers.length) throw Error('Missing discovery question associations.')
    rounds.set(runId, { runId, clarifications: questions.map((question,i) => ({question, answer: entry.answers[i]})) })
  }
  return { rounds: [...rounds.values()], additionalInstructions: idea.additionalInstructions ?? '' }
}
