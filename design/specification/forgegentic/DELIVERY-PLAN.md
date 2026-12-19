# Delivery plan: bootstrap to autonomous engineering

Proposed graph, not native execution manifest. See [BOOTSTRAP.md](BOOTSTRAP.md). Resolve scope and verifier before dispatch. Packages in `work-packages/done/` have passed their exit gate. After a package passes, move its Markdown file there and update the delivery plan, traceability links and graph index. Keep its stable ID and record the accepted commit and verifier evidence.

| Package | Dependencies | Role | Exit gate |
|---|---|---|---|
| [WP-000](work-packages/done/WP-000-baseline-and-guardrails.md) — Bootstrap: freeze stable baseline | None | [ROLE-REVIEW](agents/ROLE-REVIEW-reviewer.md) | Baseline recorded; trusted verifier location and artifact digest known; candidate branch separate; owner mandate requested if absent. |
| [WP-001](work-packages/done/WP-001-freeze-contract-and-qa.md) — Bootstrap: freeze shared interfaces and independent tests | [WP-000](work-packages/done/WP-000-baseline-and-guardrails.md) | [ROLE-QA](agents/ROLE-QA-qa.md) | Frozen acceptance profile and fixtures with exact hashes; negative tests demonstrated; no implementation worker may edit them. |
| [WP-002](work-packages/done/WP-002-spec-core.md) — First self-build worker A: specification parser and graph | [WP-001](work-packages/done/WP-001-freeze-contract-and-qa.md) | [ROLE-DEV](agents/ROLE-DEV-developer.md) | TC-001 and TC-002 pass on frozen candidate; accepted diff scope, candidate commit, logs. |
| [WP-003](work-packages/done/WP-003-mandate-core.md) — First self-build worker B: scoped mandate admission | [WP-001](work-packages/done/WP-001-freeze-contract-and-qa.md) | [ROLE-DEV](agents/ROLE-DEV-developer.md) | TC-013 core admission assertions independently pass; later runtime integration gate still mandatory. |
| [WP-004](work-packages/done/WP-004-first-integrated-proof.md) — First integrated self-build proof | [WP-002](work-packages/done/WP-002-spec-core.md), [WP-003](work-packages/done/WP-003-mandate-core.md) | [ROLE-INTEG](agents/ROLE-INTEG-integration-engineer.md) | First real self-built capability demonstrable via CLI or Studio; stable unchanged, independent checks and overlap evidence. No IDE-led feature coding after this gate. |
| [WP-005](work-packages/done/WP-005-delivery-mandate.md) — Autonomous local integration and standing mandate | [WP-004](work-packages/done/WP-004-first-integrated-proof.md) | [ROLE-INTEG](agents/ROLE-INTEG-integration-engineer.md) | TC-013 and TC-014 end-to-end independently pass incl revocation, stale head, conflict, failed merged verification, recovery. |
| [WP-006](work-packages/done/WP-006-engine-adapter.md) — Persistent worker runtime and typed adapter | [WP-004](work-packages/done/WP-004-first-integrated-proof.md) | [ROLE-DEV](agents/ROLE-DEV-developer.md) | TC-006–009 pass including newly free slot, crash, real smoke, cancellation and budget. |
| [WP-007](work-packages/done/WP-007-planner-and-trace.md) — Role-driven change plans and spec-to-evidence trace | [WP-004](work-packages/done/WP-004-first-integrated-proof.md) | [ROLE-PLAN](agents/ROLE-PLAN-planner.md) | TC-003–005 and TC-010 pass; two tasks dispatched through integrated runtime later. |
| [WP-008](work-packages/done/WP-008-self-hosting-vertical-slice.md) — Autonomous second self-build and targeted repair | [WP-005](work-packages/done/WP-005-delivery-mandate.md), [WP-006](work-packages/done/WP-006-engine-adapter.md), [WP-007](work-packages/done/WP-007-planner-and-trace.md) | [ROLE-DIAG](agents/ROLE-DIAG-diagnostician.md) | TC-011/012/014/019 pass; core portion TC-020 proven; zero routine intervention after mandate in this scoped run. If fails, remain on Stable and record exact blocker. |
| [WP-009](work-packages/done/WP-009-studio-and-preview.md) — Studio control centre and actual generated preview | [WP-008](work-packages/done/WP-008-self-hosting-vertical-slice.md) | [ROLE-UX](agents/ROLE-UX-ux-designer.md) | TC-015 and TC-016 pass; no manual path-to-task mapping for ordinary work. |
| [WP-010](work-packages/done/WP-010-release-and-incidents.md) — Release pipeline and operations | [WP-008](work-packages/done/WP-008-self-hosting-vertical-slice.md) | [ROLE-OPS](agents/ROLE-OPS-devops.md) | TC-017 and TC-018 pass; prior release preserved on failure. |
| [WP-011](work-packages/done/WP-011-final-promotion.md) — Full benchmark, product walkthrough and promotion decision | [WP-009](work-packages/done/WP-009-studio-and-preview.md), [WP-010](work-packages/done/WP-010-release-and-incidents.md) | [ROLE-REVIEW](agents/ROLE-REVIEW-reviewer.md) | TC-020 fully verified, complete evidence map, operator decision, stable rollback plan and explicit release metadata. |

## Dependency graph

~~~mermaid
flowchart TD
    W0[WP-000 Baseline] --> W1[WP-001 QA contract]
    W1 --> W2[WP-002 Spec graph]
    W1 --> W3[WP-003 Mandate core]
    W2 --> W4[WP-004 Integrated proof]
    W3 --> W4
    W4 --> W5[WP-005 Auto integration]
    W4 --> W6[WP-006 Runtime]
    W4 --> W7[WP-007 Planner]
    W5 --> W8[WP-008 Second self-build]
    W6 --> W8
    W7 --> W8
    W8 --> W9[WP-009 Studio]
    W8 --> W10[WP-010 Operations]
    W9 --> W11[WP-011 Promotion]
    W10 --> W11
~~~

First real capability after WP-004; hands-off self-build target after WP-008. Do not wait for WP-011 to leave IDE-led coding.
