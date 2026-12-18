# Bootstrap runbook — leave the IDE quickly

## 0. Protect and pin Stable
Read current AGENTS.md; inspect actual branch, HEAD, status, remote and running release. Never reset/discard unrelated work. Pin v0.3.2 or actual verified current Stable binary, source SHA and binary digest; use separate Next worktree/branch, ports, state and artifacts. External verifier/log/state directories must be private, operator controlled and outside worker scope. Record tool versions and existing test results; if unavailable, capture exact blocker, not a fake pass. Baseline commands (adapt to current instructions):

~~~sh
git status --short --branch
git rev-parse HEAD
cargo fmt --manifest-path engine/Cargo.toml --all -- --check
cargo clippy --manifest-path engine/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path engine/Cargo.toml --locked
npm --prefix apps/prototype run build
npm --prefix apps/prototype test
~~~

Do not bypass sandbox/security or print credentials. Use Rust for new runtime logic; JS/TS for web; no new Python dependency.

## 1. Start real self-build
WP-001: have QA use Stable for a bounded specification/acceptance preparation task. Freeze JSON front matter, graph/mandate interfaces, test fixtures and external Rust harness. QA owns tests, trusted controller admits them; demonstrate fail-before/pass-after on isolated candidate modules. If not wired into main executable yet, QA harness compiles candidate module in disposable controlled test workspace with pinned existing dependencies. Scope and harness protected from developers.

WP-002 and WP-003: independent Rust parser/graph module and pure mandate admission module. Separate writable files, no simultaneous shared module registration; WP-004 wires them. Resolve actual scopes and external acceptance functions. Native schema from existing engine docs; check current version. This is illustrative template only, not executable until placeholders resolved:

~~~json
{
  "parallelism": 2,
  "integration": {
    "branch": "<approved unchecked local candidate branch>",
    "verify": ["<absolute trusted merged verifier path>"]
  },
  "tasks": [
    {"id":"WP-002","depends_on":[],"prompt":"<pinned scope and role tasks>","acceptance":["<absolute trusted verifier>","TC-001","TC-002"],"attempts":2,"timeout_secs":1800,"scope":["<validated specification module path>"]},
    {"id":"WP-003","depends_on":[],"prompt":"<pinned scope and role tasks>","acceptance":["<absolute trusted verifier>","TC-013-core"],"attempts":2,"timeout_secs":1800,"scope":["<validated mandate module path>"]}
  ]
}
~~~

With a verified stable executable and real admitted native manifest:

~~~sh
"$STABLE_ENGINE" run "$NEXT_CHECKOUT" "$TRUSTED_NATIVE_PLAN" "$RUN_DIR"
"$STABLE_ENGINE" integration-status "$RUN_DIR"
~~~

Under v0.3.2 passed candidates may need separate exact-commit approval and advance. Respect old gate; never forge approval. Revalidate moved destination. Capture real overlapping worker start/end, distinct worktrees, independent checks, candidate commits, combined verification. WP-004 wires modules, exposes actual spec validate/impact functionality and demonstrates it on this pack. First pilot is NOT yet fully autonomous and module checks do not prove whole story. No IDE-led feature coding after verified first proof.

## 2. Handover to Forgegentic
WP-005/006/007 follow WP-004, with negotiated interfaces/ownership and serialized shared wiring. Dispatch with Forgegentic, not manually managed IDE sessions. WP-005 adds scoped mandate auto-integration; WP-006 durable runtime/adapter; WP-007 planner, roles, trace and QA. WP-008 runs Next side-by-side under Stable to actually implement a second scoped improvement with injected recoverable failure and integrated proof. Keep explicit wave budgets, stable unchanged and prior artifacts. Don't claim autonomy if per-task approvals or manual repair required; record exact blocker.

## 3. Productize
WP-009 Studio and generated preview; WP-010 release, incident/rollback; WP-011 independently verified benchmark/promotion recommendation. No cloud fleet, Codex app-server migration, full UI rewrite or generic graph database needed before the first self-build.

## Each wave handoff
Record actual plan/spec/mandate digests, baseline and stable digest, attempt and verdict, overlap, accepted/integrated commit, evidence ID per criterion, usage and each human intervention, next ready package. Missing evidence = incomplete. Preserve last known good stable binary and explicit promotion/rollback.

Preserve the independently checked [Studio regression criteria](STUDIO-REGRESSION.md) across bootstrap, self-hosting and promotion.
