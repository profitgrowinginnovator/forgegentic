# Forgegentic manages Forgegentic

## Current boundary

| Lifecycle stage | Verified behavior | Missing for the walkthrough |
| --- | --- | --- |
| Idea and discovery | The approved workspace has an Idea stage and example workflows. | Managed product, real idea intake, Codex discovery and an answer loop. |
| Prototype and planning | The approval preview evaluates workflows through the Rust CLI or local simulator. Lifecycle outputs are seeded. | Isolated preview builds, versioned feedback, prototype approval, and native plans generated from that evidence. |
| Build and verification | The engine runs parallel sandboxed Codex workers, freezes candidate commits, and records independent acceptance and live evidence. | UI-originated plans, repair under shared budgets, and automatic integration under a standing mandate. |
| Review and integration | The integration UI shows exact diff and evidence, and an operator decision can authorize a branch-scoped update. Alpha and SQL have integrated on the pilot branch. | Separate mandate authority, validated at plan admission and at publication, with explicit escalation. |
| Deploy, operate, evolve | The lifecycle examples simulate these stages. The local Docker daemon is reachable with operator permission. | Real release artifacts, isolated Docker environment, health, logs, incidents, rollback and a traceable follow-up idea. |

The bootstrap destination is currently `pilot/v0.1.1` at `80c34cd`. Wire and Browser still require fresh approvals at their respective destination heads. The dependent proof must run from the integrated history and pass independent verification before bootstrap promotion. The old release binary and its state remain outside worker checkouts.

## Proposed first feature

An operator registers Forgegentic and submits an idea for turning a local candidate release health failure into a tracked engineering request. Discovery asks which signal qualifies as unhealthy and what remediation is permitted. The approved interactive revision shows the local release, its real health evidence, the incident, and the linked request. The first controlled failure stops only the candidate container. The operator can follow the incident into a corrective request and see evidence that rollback or repair restored health. The feature and workflow details are pending a human decision.

## Draft engineering mandate

The unit of authorization is a versioned mandate bound to the managed repository identity, exact approved requirements digest, exact interactive prototype digest and the authorized candidate branch. This draft grants no authority until approved.

| Control | Proposed boundary |
| --- | --- |
| Product | Forgegentic's local walking skeleton and the single feature above. Existing Track A navigation and review layout remain the reference. |
| Repository | This local Forgegentic repository. Source starts from the human-promoted stable bootstrap commit. Integrate only into a dedicated, unchecked `lifecycle/walking-skeleton` branch. No writes to `master`, remote branches, release tags or unrelated repositories. |
| Allowed changes | Workspace lifecycle UI, managed-product state and discovery, native-plan translation, mandate enforcement, local packaging and local Docker provider, and tests for those features. Each executable task declares exact paths. No edits to sandbox policy, operator credentials, existing historical evidence or stable release contents. |
| Engineering budget | At most three simultaneous workers, two attempts per task, 300 seconds per attempt, and 60 aggregate worker-minutes for the first slice. Escalate before increasing a bound. Model/token charges are not hard-capped by the bootstrap. |
| Acceptance | Trusted checks live outside worker checkouts. Verify exact candidate scope, frozen commit and acceptance digest, required browser and engine tests, provider smoke checks, and destination snapshot before publishing. Require independent post-integration verification. A worker's completion message is never acceptance. |
| Integration | A matching active mandate may authorize verified routine changes to the single candidate branch. A changed scope, prototype, requirements, forbidden destination, failed gate or revoked authority pauses dispatch or publication. Every automatic decision records the mandate revision and candidate evidence. |
| Deployment | Launch only a labeled, disposable local candidate container with loopback exposure, no privileged flags, no worker Docker socket and no source/state volume mounts. Keep stable and candidate ports and data separate. Only the named candidate environment may be stopped, restarted or rolled back automatically by the provider. |
| Human escalation | Significant scope or UX changes, architecture and governance changes, verifier trust or elevated privileges, exhausted budgets, unresolved conflicts, remote actions, stable release promotion and all protected production actions. |

For the first slice, use one local operator identity and one product. Browser mutations are same-origin on loopback. Keep operator decisions, Git publication and Docker control outside worker authorities. Deployment approval grants only the exact declared local action.

## Native workstreams

The stable scheduler executes these workstreams after the relevant approvals. Preparation and observation components can advance in parallel. A dependent workstream starts only when its preceding interface and commit are integrated into its baseline.

| Workstream and owned paths | Depends on | Evidence before handoff |
| --- | --- | --- |
| Shared specifications in `contracts/lifecycle/v1/` | Feature and draft-mandate review | Versioned product, idea, requirements, prototype, mandate, plan, release, observation and incident examples. Record state transitions and error semantics. |
| Product and discovery in `engine/src/lifecycle/`, `apps/prototype/src/lifecycle/` | Shared specifications | UI registers the real repository, submits an idea and persists a Codex discovery result and user answers. Start with local durable state. |
| Preview provider in `engine/src/preview/`, `apps/prototype/src/preview/` | Shared specifications | One isolated browser preview built from actual files, revision and approval bound to the same artifact. Use the provider contract for later CLI, API and workflow previews. |
| Mandate and plan interface in `engine/src/mandate/`, `apps/prototype/src/planning/` | Shared specifications | Persist approval, then validate worker path ownership, budgets, verifier identities and destination. Translate discovery output into native plans; the existing engine remains the scheduler. |
| Local release, Docker and health provider in `engine/src/providers/` and `deploy/local/` | Shared specifications | Reproducible candidate image labeled with commit and digest, observed local health, logs and restart or rollback. Test from the operator boundary without mounting the Docker socket in workers. |
| Incident and follow-up in `engine/src/incidents/`, `apps/prototype/src/operations/` | Product, discovery, provider | A real candidate health failure yields one durable incident and a linked idea, runs remediation inside the mandate, and records healthy recovery. |
| Workspace integration | Approved prototype, validated generated plan, and all providers | On the approved Idea → Evolve flow, replay the 17-step acceptance scenario from the product brief. Preserve run IDs, preview revisions, approval keys, integration commits, image digests, health samples, incident ID and recovery evidence. Escalate release promotion. |

The first implementation batch should cover product intake and discovery, preview infrastructure, and the scoped operations provider in parallel when their input contracts and mandate are approved. Automatic publication remains disabled until mandate enforcement has its own acceptance evidence. Keep the installed stable engine immutable while those changes run.
