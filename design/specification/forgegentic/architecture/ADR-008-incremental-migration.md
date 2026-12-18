---
{
  "schema_version": 1,
  "id": "ADR-008",
  "type": "architecture_decision",
  "title": "Incremental migration from the existing repository",
  "revision": 1,
  "status": "proposed",
  "addresses": [
    "US-006",
    "US-008",
    "US-013",
    "US-014",
    "US-019",
    "US-020"
  ],
  "priority": "P0"
}
---

# Incremental migration from the existing repository

## Reviewed baseline
Source review of main, v0.3.2 (17 December 2026). Confirm current checkout and read AGENTS.md before any implementation. The previous review was static, not a fresh runtime test.

## Preserve and evolve
- [studio-candidate.mjs](https://github.com/profitgrowinginnovator/forgegentic/blob/main/apps/prototype/studio-candidate.mjs#L92-L99): One task, parallelism 1: route to planner and DAG.
- [draft_pr.rs](https://github.com/profitgrowinginnovator/forgegentic/blob/main/engine/src/cli/draft_pr.rs#L150-L174): Single-task publishing restriction: aggregate branch candidate.
- [orchestrator.rs](https://github.com/profitgrowinginnovator/forgegentic/blob/main/engine/src/orchestrator.rs#L356-L361): Whole-batch wait: event-driven scheduling.
- [orchestrator.rs](https://github.com/profitgrowinginnovator/forgegentic/blob/main/engine/src/orchestrator.rs#L519-L549): Direct ephemeral CLI: wrap adapter, capture structured events.
- [orchestrator.rs](https://github.com/profitgrowinginnovator/forgegentic/blob/main/engine/src/orchestrator.rs#L609-L666): Per-candidate approval: retain exact evidence, add standing mandate.
- [studio-verify.mjs](https://github.com/profitgrowinginnovator/forgegentic/blob/main/apps/prototype/studio-verify.mjs): Schema/scope checks: requirement-linked executable tests.
- [verifier_profile.rs](https://github.com/profitgrowinginnovator/forgegentic/blob/main/engine/src/cli/verifier_profile.rs#L13-L35): Forgegentic-specific profile: generalise profiles later.
- [studio-lifecycle.mjs](https://github.com/profitgrowinginnovator/forgegentic/blob/main/apps/prototype/studio-lifecycle.mjs#L58-L92): Checklist/walkthrough generator: generated isolated artifact.
- [ProductStudio.tsx](https://github.com/profitgrowinginnovator/forgegentic/blob/main/apps/prototype/src/ProductStudio.tsx#L221-L223): Plan/operate/evolve placeholders: runtime projection.
- [studio-bridge.mjs](https://github.com/profitgrowinginnovator/forgegentic/blob/main/apps/prototype/studio-bridge.mjs#L38-L58): Browser-triggered reconciliation: service owns state.
- [studio-releases.mjs](https://github.com/profitgrowinginnovator/forgegentic/blob/main/apps/prototype/studio-releases.mjs): Local release/rollback exists: connect committed artifacts and incident loop.

Existing parallel scheduler, per-attempt worktrees, scope checks, independent acceptance, freeze, CAS integration, recovery, Docker verifier and local rollback are assets, not throwaways. Treat proposed module paths as provisional. Keep migration changes small; do not require app-server, cloud, database rewrite or full Studio redesign before the first self-build.
