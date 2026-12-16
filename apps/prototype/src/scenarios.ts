import cases from '../../../contracts/v1/cases.json'
import type { Workflow } from './evaluate'

export const initialWorkflow = cases.find(item => item.name === 'waiting')!.request.workflow as Workflow

export const lifecycle = [
  { id: 'define-idea', title: 'Idea', task: 'Define workflow replay', detail: 'Capture the need for operators to reproduce approval decisions.', output: 'Brief · deterministic workflow replay' },
  { id: 'plan-build', title: 'Plan', task: 'Plan the replay workflow', detail: 'Define dependencies, acceptance checks and the release gate.', output: 'Plan · steps, dependencies and acceptance checks' },
  { id: 'build-feature', title: 'Build', task: 'Build Forgentic’s replay feature', detail: 'Simulate Forgentic implementing its own workflow simulator.', output: 'Build · workflow evaluation and snapshot viewer' },
  { id: 'verify-feature', title: 'Verify', task: 'Verify the workflow contract', detail: 'Simulate running the shared golden cases before the release review.', output: 'Verification · waiting, approval, rejection and validation cases' },
  { id: 'approve-release', title: 'Review', task: 'Approve release', detail: 'Review the simulated checks and decide whether Forgentic should deploy the feature.', output: 'Decision · production release approved' },
  { id: 'deploy-release', title: 'Deploy', task: 'Deploy Forgentic', detail: 'Simulate rolling out the replay feature to the production environment.', output: 'Deployment · Forgentic v0.2 available' },
  { id: 'operate-release', title: 'Operate', task: 'Observe production', detail: 'Inspect simulated health and surface an operator request for clearer blocked-step context.', output: 'Observation · healthy rollout, blocked-step context requested' },
  { id: 'maintain-release', title: 'Maintain', task: 'Triage operator feedback', detail: 'Turn the operator request into a maintenance item and verify the current release remains healthy.', output: 'Maintenance · blocked-step context prioritised' },
  { id: 'evolve-product', title: 'Evolve', task: 'Create the next iteration', detail: 'Use operational feedback to propose the next improvement to Forgentic itself.', output: 'Next idea · explain which prerequisite blocked each step' },
]

export const lifecycleWorkflow: Workflow = {
  steps: lifecycle.map(({ id }, index) => ({
    id, kind: id === 'approve-release' ? 'approval' : 'task',
    dependsOn: index === 0 ? [] : [lifecycle[index - 1].id],
  })),
}

export const nextWorkflow: Workflow = {
  steps: lifecycleWorkflow.steps.map(step => ({
    ...step,
    id: step.id === 'define-idea' ? 'explain-blocked-steps' : step.id,
    dependsOn: step.dependsOn.map(id => id === 'define-idea' ? 'explain-blocked-steps' : id),
  })),
}
