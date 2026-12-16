export type Decision = 'approve' | 'reject'
export type State = 'pending' | 'succeeded' | 'awaiting_approval' | 'rejected' | 'blocked'
export type ErrorCode = 'INVALID_JSON' | 'INVALID_REQUEST' | 'INVALID_WORKFLOW' | 'INVALID_DECISION'
export type Step = { id: string; kind: 'task' | 'approval'; dependsOn: string[] }
export type Workflow = { steps: Step[] }
export type EvaluationRequest = { version: 1; workflow: unknown; decisions: Record<string, Decision> }
export type Snapshot = {
  version: 1
  status: 'waiting' | 'completed' | 'rejected'
  steps: { id: string; state: State }[]
  events: { seq: number; stepId: string; state: State }[]
}
export type EvaluationResponse = Snapshot | { version: 1; error: { code: ErrorCode } }
export type Adapter = (request: EvaluationRequest) => Promise<EvaluationResponse>

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasShape(value: unknown, keys: string[]): value is Record<string, unknown> {
  return isObject(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key))
}

function isStep(value: unknown): value is Step {
  return hasShape(value, ['id', 'kind', 'dependsOn']) &&
    typeof value.id === 'string' && (value.kind === 'task' || value.kind === 'approval') &&
    Array.isArray(value.dependsOn) && value.dependsOn.every(id => typeof id === 'string')
}

function error(code: ErrorCode): EvaluationResponse {
  return { version: 1, error: { code } }
}

export async function evaluate(request: unknown): Promise<EvaluationResponse> {
  if (!hasShape(request, ['version', 'workflow', 'decisions']) || request.version !== 1 ||
      !hasShape(request.workflow, ['steps']) || !isObject(request.decisions)) {
    return error('INVALID_REQUEST')
  }
  const { steps } = request.workflow
  if (!Array.isArray(steps) || !steps.length || !steps.every(isStep)) return error('INVALID_REQUEST')

  const byId = new Map(steps.map(step => [step.id, step]))
  if (byId.size !== steps.length || steps.some(step => !step.id || /[^A-Za-z0-9_-]/.test(step.id) ||
      new Set(step.dependsOn).size !== step.dependsOn.length ||
      step.dependsOn.some(id => !byId.has(id)))) return error('INVALID_WORKFLOW')

  const visited = new Set<string>()
  const ordered: Step[] = []
  while (ordered.length < steps.length) {
    const next = steps.find(step => !visited.has(step.id) && step.dependsOn.every(id => visited.has(id)))
    if (!next) return error('INVALID_WORKFLOW')
    visited.add(next.id)
    ordered.push(next)
  }

  const decisions = new Map(Object.entries(request.decisions))
  for (const [id, decision] of decisions) {
    if (byId.get(id)?.kind !== 'approval' || (decision !== 'approve' && decision !== 'reject')) {
      return error('INVALID_DECISION')
    }
  }

  const states = new Map<string, State>()
  const events: Snapshot['events'] = []
  for (const step of ordered) {
    const dependencies = step.dependsOn.map(id => states.get(id))
    let state: State = 'pending'
    if (dependencies.some(dep => dep === 'rejected' || dep === 'blocked')) {
      state = 'blocked'
    } else if (dependencies.every(dep => dep === 'succeeded')) {
      const decision = decisions.get(step.id)
      decisions.delete(step.id)
      if (step.kind === 'task' || decision === 'approve') state = 'succeeded'
      else state = decision === 'reject' ? 'rejected' : 'awaiting_approval'
    }
    states.set(step.id, state)
    if (state !== 'pending') events.push({ seq: events.length + 1, stepId: step.id, state })
  }
  if (decisions.size) return error('INVALID_DECISION')

  const status = events.some(event => event.state === 'awaiting_approval') ? 'waiting'
    : events.some(event => event.state === 'rejected') ? 'rejected' : 'completed'
  return { version: 1, status, steps: steps.map(({ id }) => ({ id, state: states.get(id)! })), events }
}

export function parseWorkflow(source: string): { workflow: unknown } | { code: ErrorCode } {
  let workflow: unknown
  try {
    workflow = JSON.parse(source)
  } catch {
    return { code: 'INVALID_JSON' }
  }

  // Syntax has already been checked. Inspect decoded keys before duplicate members are lost.
  const containers: (Set<string> | null)[] = []
  for (const token of source.matchAll(/"(?:[^"\\]|\\[\s\S])*"(\s*:)?|[{}\[\]]/g)) {
    if (token[0] === '{') containers.push(new Set())
    else if (token[0] === '[') containers.push(null)
    else if (token[0] === '}' || token[0] === ']') containers.pop()
    else if (token[1]) {
      const key: string = JSON.parse(token[0].slice(0, -token[1].length))
      const keys = containers.at(-1)!
      if (keys.has(key)) return { code: 'INVALID_REQUEST' }
      keys.add(key)
    }
  }
  return { workflow }
}
