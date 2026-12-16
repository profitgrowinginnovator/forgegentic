# v0.1.1 scheduler integration contract

## State and contracts

### Run modes and candidate evidence

- Integration is opt-in within the existing Rust scheduler. Persist the mode at run creation.
  Plans and stored runs without a mode retain acceptance-only behavior. In that mode, independent
  acceptance still completes a task and releases its dependents without updating a branch.
- In integration mode, freeze each attempt as a candidate commit, its tree, and the exact base
  commit used to start the attempt. Keep those objects reachable through recovery. Verify that
  the commit resolves to the recorded tree and that the candidate changes are within the task's
  authorized paths relative to its base.
- Run independent acceptance against the frozen candidate in a fresh checkout. Retain an immutable
  acceptance record identifying the run, task, attempt, candidate commit, tree, base, checks,
  outcomes, and evidence digests. Record the SHA-256 of the exact retained acceptance record bytes.
  Only a passing record whose digest and candidate identity verify is eligible for approval.

### Approval and publication

- Integration requires a separate, durable approval from an authorized reviewer. Bind it to the
  run, task, attempt, candidate commit, tree, base, acceptance SHA-256, fully qualified destination
  ref, exact expected destination head, and approved path scope. Approval of one tuple never
  authorizes a changed tuple. A passing acceptance result leaves the task awaiting integration.
- The destination is an existing, dedicated local integration branch under `refs/heads/`.
  It must be unchecked out in every worktree. Prepare the proposed result in isolation and
  fail closed if the destination is checked out. Forgegentic uses a repository-scoped branch lock
  and rechecks checkout state before the compare-and-swap. Keep unrelated Git checkouts of the
  destination out of the operator workflow during publication.
- Prepare a merge commit from the approved head and frozen candidate. Require the resulting
  changes relative to the approved head to remain within scope and run independent post-integration
  acceptance before publishing. A new expected head requires a new decision.
- A conflict stops integration and records the affected paths without moving the branch.
  A resolution requires a new frozen candidate, independent acceptance, and fresh approval.
  A stale expected head also stops publication. Recompute against the new head and obtain
  fresh approval before retrying.
- Publish with an atomic ref compare-and-swap from the approved expected head to the prepared
  result commit. A mismatch leaves the ref untouched. Worker and acceptance checkouts never
  publish to the destination.

### Recovery and dependency scheduling

- Before publication, durably journal the approved tuple and the exact result commit. Retain
  that commit and serialize pending publications for the destination through reconciliation.
  Record the integrated commit and scheduler status after the ref update. On retry a journal
  whose recorded commit equals the destination ref can restore a missing receipt.
- On restart, reconcile an unfinished intent before publishing again or releasing successors.
  If the destination equals the recorded result, finalize the receipt. If it is still at the
  expected head, revalidate evidence, approval, and worktree safety before retrying the same CAS.
  If it is at another commit, the old decision cannot publish again. Keep the journal for
  operator reconciliation when an external process has moved the ref.
- In integration mode, release a dependent only after every prerequisite has a durable
  integrated receipt and its result is in the destination history. Pin the dependent attempt
  to the destination head checked for those results. Pending approvals, conflicts, stale heads,
  and unresolved publication intents keep their dependents blocked.

## State transitions

`pending → running → passed → integrated` is the successful integration-mode path.
`passed` indicates independently accepted content and can include a saved decision or integration
failure. Failed attempts retry within their configured bounds. Terminal failures and rejection
block dependents. A stale decision cannot publish and the UI offers a new binding on the new head.
Compatibility runs end at `passed`.

See [the release candidate notes](V011.md) for verification and operational limitations.
