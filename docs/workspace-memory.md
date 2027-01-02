# Workspace memory

Keep the project context in the repository, where each pinned candidate checkout and specialist can read the same reviewed version. Agent sessions can be ephemeral. The project history continues through Git commits, review evidence, and concise handoff notes.

| File | Purpose |
| --- | --- |
| `AGENTS.md`, with nested files as needed | Language rules, ownership, acceptance commands, and repository conventions. |
| `.agents/skills/<skill>/SKILL.md` | Repeatable procedures for architecture, implementation, verification, security review, or release. Add references and examples only when useful. |
| `docs/workspace-memory.md` | Durable decisions, active constraints, and where to find evidence. Larger decisions can link to dedicated documents. |
| A reviewed PR or handoff note | The exact baseline and candidate, remaining work, checks run, and decisions the next specialist needs. |

Codex discovers project instructions and repository-local skills from the checkout. Prefer short instructions and links to the relevant reference. [OpenAI guidance on repository-local skills](https://developers.openai.com/blog/skills-agents-sdk)

Executable hooks and acceptance commands run with real permissions. Store examples and documentation in Git. Enable an executable hook only through operator-approved configuration for the reviewed revision. Store credentials in the operator's credential store and keep transcripts and private scratch work outside Git. For public workspaces, commit only information suitable for public history.

## Hand off a verified change

Read the root and applicable nested `AGENTS.md` files at the pinned revision. Prefer Rust, use JavaScript for web interfaces and do not add Python. Put reusable steps in a project skill. Record durable workflow decisions here with their rationale and links to reviewed evidence. Keep run-specific details in a reviewed handoff or PR so another specialist can resume without the original session.

| Handoff field | What to record |
| --- | --- |
| Starting point | Repository, base branch, full baseline SHA, approved prototype revision and allowed paths |
| Result | Frozen candidate SHA, diff link and any earlier candidate it replaces |
| Checks | Verification profile, commands, outcomes, evidence links and skipped platform checks |
| Next decision | Outstanding questions, reviewer feedback, who decides and the next action |

Keep results tied to their original commits. If the base moves or the candidate changes, add a new record with fresh evidence. Repository instructions, skills and handoffs cannot authorize execution. The operator controls [verification, scope and release settings](../deploy/local/README.md).

## Forgegentic decisions

- The installed Studio UI uses the original workspace dashboard with multiple ideas, with separate GitHub repository creation and connection paths.
- GitHub-backed workspace history follows the source repository's visibility. Local history remains available.
- A candidate must be frozen and independently checked before an operator can approve its exact commit for publication. The default branch remains under the repository's normal review workflow.
- Installed Studio, workspace checkouts, and candidate runtimes have separate locations so tests and upgrades need not replace the running application.

## Prototype approval

Revision 7 of the installed workspace prototype was approved by the workspace operator on 2026-12-17 with **“Looks good”**, authorizing production work on the restored dashboard and the Add workspace UX. The interactive revision was verified in Chrome at desktop and mobile widths before approval. The candidate and update actions in the prototype were simulations.

Revision 8 was approved on 2026-12-17. It introduces workspace verifier profiles, with explicit profile and scope approval before automatic candidate builds. Publishing still requires a separate exact-commit approval.

The operator approved revision 1 of the repository instructions and self-development release loop pilot on 2026-12-20. Its scope is limited to this file and `deploy/local/README.md`.

On 2026-12-22 the operator approved recovery preview 1 on condition that Fix and rebuild appears inside Studio. The Verify stage offers a fresh build with failure context, verification settings and idea rework. Earlier attempts remain available on disk.

The operator approved the interactive lifecycle and backlog preview on 2026-12-22 for implementation and release. Prototype walkthroughs are optional. Approval of the current revision and approval of the exact verified release remain separate decisions.

On 2026-12-23 the operator approved FG-03 revision 1 (60fb67c7-1c19-4824-b32c-6953e4fdc52a) for implementation on macOS, Windows and Linux. Installation requires a separate local decision for the exact release. See [update acceptance](studio-updates.md).

On 2026-12-23 the operator approved interactive preview 1 for Test prototype and Expand in the existing Studio review. Screen actions simulate local interactions only. Discovery and builds record project context and verified prerequisite evidence under the attempt’s .forgegentic directory. Missing optional project notes do not prevent development. Preserve existing approval and publication checks.

On 2026-12-24 the operator approved the interactive Studio viewer preview on port 5237 with REG-07A as the example. The approval covers Test prototype, Work report, Desktop, Mobile, Reset and Expand. Regentic implementation still requires its own current revision approval. See [visual design review](visual-design-review.md).

The operator also approved the desktop and mobile comparison preview on port 5239 for Verify and Review. Display evidence only for the selected candidate commit and approved design.

- 2026-12-24 — Approved interactive Studio recovery preview on port 5245. Verify offers Retry verification for an unchanged saved candidate beside Fix and rebuild.

- 2026-12-24 — Approved interactive Fix bug preview on localhost:5256. One action authorizes a targeted correction and verification from an idea or existing report. Deployment still requires approval.
- 2026-12-24 — Approved localhost:5258 split button supersedes the form dropdown. New idea opens the normal form and the adjoining arrow offers Fix bug.
- 2026-12-24 — Approved localhost:5259 workflow selector for Fix bug. Explicit filenames are opt-in. Deployment still requires review of the verified commit.

## Forgegentic 1.0 autonomous delivery

On 2026-12-25 the operator approved the Gentics master architecture v1.0 (SHA-256 `025d94fbe1bcda18c46b79755421fb068a1c3fccb9ea4b2db0e6fd41eaf129a9`) and a fresh GitHub main baseline at `66abec19239be96768c9d5c6e4c189a5b7666bd1738e0cd08b572df398bbb68a`. Target Forgegentic 1.0.0, starting with 1.0.0-alpha.3. Preserve existing workflow contracts.

The initial Procurement Review trial has two working days, up to two implementation workers, three repair attempts per root cause, existing subscriptions only and no additional paid infrastructure. Use Fastgentic 0.5.3 for preliminary tests. Qualify 0.5.4 before integration. Solution Contract approval, prototype approval, independent verification, owner acceptance and release authorization remain separate decisions.

The owner approved Procurement Review draft 1, SHA-256 `d395f0bc2b169d607cb0001032e0e6e9ce67f8f0bc36f413cb8aa8c20f46aab8`, on 2026-12-25. This covers local synthetic requests, independent review starting at 100000 GBP pence and no payments. It grants no publication authority. The [solution verification protocol](lifecycle/SOLUTION-VERIFICATION.md) covers pinned inputs and pre-build review.

### 2027-01-02 · Release handoff
The owner approved interactive preview revision 1 (SHA-256 `071c424d0489b420f5f9429e17391165871a8ca6e3b868bf5b52fd0839486c00`) before implementation. Show environment review in the plan, link to pending GitHub approval, explain blocked replacements and identify both revisions on verified recovery. Recovery observes existing publications only. GitHub approval remains separate.

### 2027-01-02 · Discovery and prototype refinement
The owner approved interactive preview revision 1 (SHA-256 `d4407e38e0bced29dd87aedf18329f504bd36411183c6c275f896e4252e24435`) before implementation. Default to product decisions, keep engineering blockers separate and support zero questions. Prototype-only feedback preserves discovery. Updating requirements and full reassessment are separate actions.

### 2027-01-02 · Offline reviewer verification
R4 candidate 51824ecf replayed in isolated Docker with a temporary test reviewer and an uncommitted fixture harness. Both 390px and 1440px accepted the signed recommendation. Both failed the next mission creation assertion because the saved application always denies dispatch. Rebuild the candidate with the fixture harness and implement authorized dispatch. No live approval or mission was created.

### 2027-01-02 · Regentic repair intake
The installed local checkout accepts signed R4 workflow reports into planning. See engine/sdlc/README.md for trust provisioning and execution boundaries. A disposable report generated by R4 attempt 5 in offline Docker was admitted against its original Git commit. Concurrent CLI calls returned identical signed receipts and one idea. The scoped plan bound successfully, a broad scope failed and removing trust blocked the mission. No live intake, Fastgentic execution, candidate deployment or Regentic product change was performed.
