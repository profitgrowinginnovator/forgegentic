# Self-development roadmap

The approved baseline is `d0a21d7`. For new user-facing capabilities and significant behavior changes, create a clickable revision, compare it against that baseline, and record human approval before implementing the production change. The roadmap puts prototype review ahead of interface and implementation work.

## Capability inventory and gaps

| Approved experience | Current v0.1 capability | Gap and prerequisite |
| --- | --- | --- |
| Release example and custom JSON workflow | Browser editing, validation, dependency order, gate actions, reset, and events. Both Rust preview and browser simulator pass the same v1 cases. | Saved workflows, replay history, durable decisions and run identities need a run contract and approved retention model. |
| Idea | Lifecycle card shows a seeded, simulated brief and the generated blocked-step example. | Editable idea and feedback-linked draft require an approved Idea/Plan prototype. |
| Plan | Simulated plan output, dependency table, and custom preview. The CLI reads a separate native execution manifest with command, dependencies, attempts and deadline. | User-facing validation, review and plan export need a contract linking brief to native plan. The preview workflow remains separate. |
| Build | Stage output is simulated. The CLI runs real Codex in detached worktrees with bounded parallelism, pinned source and retries. | Browser dispatch, live progress and candidate review require a run projection, isolation design and human approval of any dispatch interface. |
| Verify | Stage output is simulated. External acceptance commands and separate logs gate real CLI attempts. | Rich verification evidence and safe execution of candidate code require an isolation contract and a read-only run projection. |
| Review | Browser approve/reject immediately recomputes the simulated gate. CLI scheduler has automatic acceptance gates. | Durable human authorization and promotion of a particular checked candidate require approved identity and evidence policy. |
| Deploy | Simulated rollout after approval. The bootstrap release can be installed locally from a pinned commit. | Real deployment and rollback need an approved fixture-backed release adapter before credentials or external publishing. |
| Operate | Simulated health and feedback. Local SQLite and logs are available for scheduler diagnostics. | Read-only run history, health observations, and operational feedback need approved run/release contracts. |
| Maintain | Simulated feedback triage. Scheduler resumes interrupted work and retries; review and promotion are manual. | Issue triage, durable links and provenance need approved lifecycle workflow and persistence decisions. |
| Evolve | Interactive next-iteration button opens the seeded blocker idea. | Draft real follow-up from recorded feedback. Blocked-cause display needs an approved prototype and compatible wire extension. |

Cross-cutting decisions requiring approval include the local execution/isolation boundary, writable roots and trusted verifier design, preview wire versioning, plan/run/approval contract shapes, durable retention, artifact attestation, deployment and rollback policy, and external integration and identity. The CLI has no native PR creation, automatic patch promotion, cancellation UI, dynamic budgets, token caps, or remote execution API. The roadmap intentionally routes promotion through human review while those decisions are open.

## PR graph and execution

[Machine-readable roadmap](../../bootstrap/roadmap.json) defines reviewable PRs with ownership, interface, prerequisites, acceptance commands, approvals, attempts and deadlines. Its first wave has three independent changes:

| PR | Deliverable | Independent acceptance |
| --- | --- | --- |
| `pilot-sql` | Read-only SQLite status and attempts cheat sheet | Check both queries against a demo database |
| `pilot-wire` | One-gate waiting and rejection CLI examples | Compare both example outputs with the installed evaluator |
| `pilot-browser` | Existing browser walkthrough troubleshooting card | Replay the same walkthrough with both adapters |

The next waves prototype the blocker, plan, run and release experiences and specify execution isolation. Approved interface contracts unlock isolated checks, plan export, run projection, blocked causes and the fixture release adapter. UI integration follows those contracts. The final wave connects operational feedback to a reviewed next-iteration draft. Root tasks may start in parallel when their file ownership is disjoint.

`prepare.py` renders selected PRs into the existing Rust scheduler's native JSON plan. It checks prerequisite and approval declarations and rejects overlapping ownership. It does not run tasks. For later waves, pass each approved task as `--task ID`, each promoted dependency as `--accepted ID`, and each review decision as `--approved NAME`. These flags are operator attestations. Before preparing a batch, verify that accepted prerequisites are actually in `--baseline`. Start each later wave from that merged commit with a fresh run directory and the *same installed* bootstrap binary. Every selected task reads the same pinned commit, so cross-wave dependencies are resolved by promotion before scheduling. No second scheduler is used.

`verify_candidate.py` verifies the baseline and file scope outside the candidate. It also checks required content for the three pilot documents. For later tasks, a green scheduler result proves scope only. Before promoting later tasks, independently run the listed checks from the reviewed candidate in an approved test environment. Running candidate test code directly as the operator is outside the current trusted verifier boundary. Record the checks, commit reviewed diffs, and pass those closed dependencies to the next wave.
