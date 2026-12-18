# Forgegentic self-development specification pack

Version 1.0 proposed · 18 December 2026 · Target: profitgrowinginnovator/forgegentic.
Source review baseline: main/v0.3.2; verify actual current SHA.

## Start here
1. Keep the pack in design/specification/forgegentic/. Do not overwrite conflicting changes.
2. Give Codex [START-CODEX.md](START-CODEX.md) once. Follow AGENTS.md and preserve dirty work; use a separate Next branch.
3. Read [BOOTSTRAP.md](BOOTSTRAP.md), [SPEC-FORMAT.md](SPEC-FORMAT.md), [MANDATE-PROPOSED.md](MANDATE-PROPOSED.md) and [DELIVERY-PLAN.md](DELIVERY-PLAN.md). Obtain explicit scoped local authority.
4. Start WP-000 and WP-001, then dispatch WP-002 and WP-003 concurrently via the existing stable scheduler. WP-004 is the first real self-built feature, not just documentation.
5. After WP-004, use Forgegentic to dispatch further engineering. Preserve old approval gates until WP-005 proves scoped auto-integration. WP-008 is the first full hands-off self-build and repair target; do not wait for the full UI, cloud or app-server redesign.

## Structure
| Folder | Purpose |
|---|---|
| vision/ | Product north star |
| epics/ | Capability groups |
| user-stories/ | User outcomes, numbered criteria |
| architecture/ | Decisions including migration from actual repository |
| components/ | Responsibility boundaries and proposed/current paths |
| test-cases/ | Independent scenarios and expected evidence |
| agents/ | Specialised role contracts |
| work-packages/ | Incremental implementation tasks, dependencies and gates |

- [TRACEABILITY.md](TRACEABILITY.md): generated story/test/work-package matrix.
- [graph-index.json](graph-index.json): generated directed graph, not a competing editable specification.
- [artifact-contract.schema.json](artifact-contract.schema.json): metadata schema; semantic rules in SPEC-FORMAT.
- [delivery-plan.json](delivery-plan.json): proposed work graph, NOT a v0.3.2 native run manifest. Resolve actual commit, approved scopes, verifier and authority before converting.
- [EVIDENCE-AND-BENCHMARK.md](EVIDENCE-AND-BENCHMARK.md): evidence rules and comparison.
- [PACK-VALIDATION.json](PACK-VALIDATION.json): static package checks.

These documents propose requirements, roles, tests and code mappings. They do not implement code, authorize actions, claim existing features or guarantee performance. QA must author and independently admit executable checks before the related implementation; proposed paths must be mapped to actual committed code. No autonomous stable promotion.
