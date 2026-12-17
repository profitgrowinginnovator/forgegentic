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

## Forgegentic decisions

- The installed Studio UI uses the original workspace dashboard with multiple ideas, with separate GitHub repository creation and connection paths.
- GitHub-backed workspace history follows the source repository's visibility. Local history remains available.
- A candidate must be frozen and independently checked before an operator can approve its exact commit for publication. The default branch remains under the repository's normal review workflow.
- Installed Studio, workspace checkouts, and candidate runtimes have separate locations so tests and upgrades need not replace the running application.

## Prototype approval

Revision 7 of the installed workspace prototype was approved by the workspace operator on 2026-12-17 with **“Looks good”**, authorizing production work on the restored dashboard and the Add workspace UX. The interactive revision was verified in Chrome at desktop and mobile widths before approval. The candidate and update actions in the prototype were simulations.

Revision 8 was approved on 2026-12-17. It introduces workspace verifier profiles, with explicit profile and scope approval before automatic candidate builds. Publishing still requires a separate exact-commit approval.
