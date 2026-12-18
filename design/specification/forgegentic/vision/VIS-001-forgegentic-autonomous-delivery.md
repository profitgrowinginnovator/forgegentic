---
{
  "schema_version": 1,
  "id": "VIS-001",
  "type": "vision",
  "title": "Forgegentic: autonomous software engineering",
  "revision": 1,
  "status": "proposed",
  "priority": "P0"
}
---

# Forgegentic: autonomous software engineering

## Outcome
A product owner describes a solution or a change; Forgegentic creates and maintains a living specification, plans and builds the solution, independently demonstrates acceptance, and proposes or performs permitted deployment. The user does not have to supervise IDE sessions.

## First measurable milestone
Use a separately installed v0.3.2 (or the verified current stable build) to develop a small, real Forgegentic Next capability in an isolated candidate branch. At least two independently scoped implementation workers overlap; a separate QA role freezes acceptance before implementation, and a trusted verifier checks the combined committed result. One initial scoped engineering mandate and explicit stable promotion are acceptable. No routine human approvals or IDE clicks after the autonomy gate is implemented. A failure must create an actionable repair or bounded escalation—not a false success.

## Product principles
- Deterministic Rust owns scheduling, policy, state, admission, evidence and publication; agents propose and execute bounded work.
- Markdown specifications and Git are authoritative for intended behaviour; generated graph indexes and execution state are rebuildable or separately persisted. Code and test evidence are bound to actual commits.
- Independent test requirements precede implementation. A passed agent message, successful process, or green candidate-owned tests alone does not prove delivery.
- Reuse current v0.3.2 engine, worktree isolation, scoped freeze, acceptance logs, integration CAS and rollback; do not restart the project.
- Agents are interchangeable roles, not permanent personalities. Start local; avoid unnecessary cloud infrastructure, microservices and speculative features.
- Stable never executes Next as its own trusted governor. Protected credentials, policy, verifier and stable binaries stay outside worker authority.

## Measures (targets, not results)
- First self-build: two overlapping real workers, one combined accepted candidate, one demonstrated feature, no false completion, no interactive IDE dependency.
- Autonomy: zero routine interventions after mandate for the scoped local pilot; count all approvals, questions, failures and manual shell work.
- Quality: every mandatory acceptance criterion linked to independently executed evidence or an explicitly approved manual gate; zero unresolved critical findings.
- Compare with VS Code + Codex on identical briefs, baseline and comparable budgets: time to verified release, human active minutes, cost/usage when available, regression count, repair recovery rate.
