export type ReleaseIntent = {
  reviewEnvironments?: string[]
  reviewUnknown?: boolean
  mode: 'merge' | 'patch' | 'tag' | 'workflow'
  token: string
  version?: string
  tag?: string
  workflow?: string
}

export type Screen = { title: string; detail: string; fields?: string[]; actions: { label: string; next: number }[] }
export type Prototype = {
  design?: { kind: 'supplied' | 'generated'; name: string; sha256: string }
  screens?: Screen[]
  invalid?: boolean
  artifact?: { kind: 'html' | 'requirements' | 'design'; html?: string; specSha256: string; digest: string }
  id: string; digest: string; revision: number; title: string; brief: string; steps: string[]; acceptance: string[]
  additionalInstructions?: string
  clarifications?: { question: string; answer: string }[]
  changes?: string; test?: { at: string; note: string }; decision?: { mode?: 'bug-fix'; status: 'approved' | 'changes-requested'; feedback?: string }
}
export type Feature = { id: string; name: string; detail: string; retiredAt?: string; retirementReason?: string }
export type Release = {
  id: string; version: string; imageId: string; revision: string; port: number; healthPath: string; featureIds: string[]; ideaIds?: string[]
  verification?: { at: string; testId: string }; approval?: { status: 'approved' | 'changes-requested'; expected?: string | null; testId?: string; feedback?: string }
}
export type StudioEnvironment = {
  current?: { id: string; releaseId: string; url: string; healthy: boolean; checkedAt: string }
  previous?: string
  operation?: { id: string; type: string; releaseId: string }
  history: { type: string; releaseId: string; from?: string; reason?: string; detail?: string; outcome: string; at: string }[]
}
export type WorkspaceReleaseState = {
  localRelease?: { buildEnabled: boolean }
  id: string; features?: Feature[]; releases?: Release[]; environment?: StudioEnvironment; cleanup?: string[]
  test?: { id: string; releaseId: string; url?: string; status: string; healthy?: boolean; checkedAt?: string; error?: string }
}
export type StudioMutation = (action: Record<string, unknown>) => Promise<unknown>
