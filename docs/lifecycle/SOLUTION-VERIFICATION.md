# Candidate verification for a solution trial

Forgegentic 1.0 alpha supports a single scoped task in an integration plan. The opt-in check runs after Git freezes the candidate and before it becomes eligible for review. Existing tasks without a solution field keep their original acceptance protocol. The operator controls the plan, contract, criteria and executable. Protect those files outside the repository and run directory. Review the exact contract and independently control the verifier before authorizing a mission.

Add this object to the task. Replace the placeholders with absolute paths and lowercase SHA-256 digests of the original bytes. The verifier digest covers the executable at acceptance[0]. Use a dedicated verifier executable and protect its dependencies separately. Pinning a shell interpreter alone leaves the script unpinned.

```json
{
  "solution": {
    "contract": "/trusted/contract.md",
    "approval": "/trusted/contract-decision.json",
    "approval_sha256": "<owner decision digest>",
    "contract_sha256": "<contract digest>",
    "acceptance": "/trusted/acceptance.json",
    "acceptance_sha256": "<criteria digest>",
    "verifier_sha256": "<executable digest>"
  }
}
```

Use parallelism 1 or 2 and at most four attempts including the initial build. A trial has one task so that a fresh task cannot reset the repair count within the run. Protect the run directory and reuse it when resuming. A new run has a separate budget. Existing mandates can impose tighter limits.

The criteria file has schema gentics.acceptance.v1 and a cases array. Every case requires a unique id and boolean mandatory. Use the approved candidate criteria for this stage. Keep package-level installation, independent review and owner decisions in their separate acceptance process.

## Verifier protocol

The verifier runs in the detached accepted-tree worktree. FORGEGENTIC_CONTRACT and FORGEGENTIC_ACCEPTANCE point at the input files. FORGEGENTIC_COMMIT and FORGEGENTIC_ATTEMPT identify the assessed revision and positive attempt number. Independently check the checkout and compute the digests from the files. Return one UTF-8 JSON object on stdout and put diagnostics on stderr. The report and criteria each have a 1 MiB limit.

```json
{
  "contract_sha256": "<contract digest>",
  "acceptance_sha256": "<criteria digest>",
  "commit": "<full Git commit>",
  "attempt": 1,
  "cases": [
    {"id":"TC-01","status":"FAIL","observed":"Request completed while independent review was required"}
  ]
}
```

Exit zero for a completed assessment, including a report of failed assertions. List every mandatory case exactly once and exclude optional cases. Provide a nonblank observation per result. Only all PASS can reach candidate review. FAIL permits repair within the remaining budget. A duplicate failed tree with the same failed IDs stops further attempts. BLOCKED, SKIPPED, missing or stale results, malformed output and verifier process errors prevent attestation and automatic repair.

Inspect the solution field from `forgegentic integration-status RUN_DIRECTORY` and the attempt files solution.json, acceptance.stdout, acceptance.stderr and diagnostic.json on failure. The candidate attestation binds the acceptance logs. Summary files and result strings alone cannot establish independent execution, identity or artifact provenance. The trial check grants no publication authority.

## Reproduce the scheduler tests

```sh
cargo test --manifest-path engine/Cargo.toml --locked solution
```

The tests use disposable Git repositories, scripted workers and verifier fixtures. They cover repair, replay, blocked evidence, repeated failures, input substitution and budget rejection. They do not establish Fastgentic compatibility or package acceptance.

## Signed planning review

For the P3 trial include a review object inside solution. Only use operators' authenticated paths in the trusted integration plan. A builder must never supply executable paths or its own review decision.

```json
{
  "review": {
    "host": "/trusted/fastgentic-host",
    "host_sha256": "<verified host binary digest>",
    "deployment": "/trusted/review-deployment.json",
    "deployment_sha256": "<operator profile digest>",
    "controls": ["audit", "independent-review"]
  }
}
```

The deployment grants the planner principal access to reviewer and checker. The reviewer route uses forgegentic.reviewer@1 and dispatches to the signed checker. The [component guide](../../engine/extensions/README.md) describes the guest builds. Keep application binaries, route signatures, deployment and trust roots in the operator area.

Before dispatch the scheduler adds a reserved subject identifier binding the repository, base commit and serialized native plan. It passes the exact UTF-8 control list to the signed application. The signed component returns a finding bound to those input bytes. The host must complete within 60 seconds or the remaining run deadline, whichever is shorter. A missing control, malformed or inconsistent response, deployment change or unavailable host stops admission. See plan-review/decision.json and reviewer.stdout. Reopening the same run verifies the saved decision against the original subject and response. An amended plan requires a new approved run. The example only checks declaration of independent review. Verify enforcement with separate user identities and independently protected acceptance evidence.

## Contract decision

Every solution plan requires an operator-controlled decision file. Pin the exact bytes separately from the contract. Supply a JSON object with decision APPROVED, role owner, contract_sha256 matching the contract, release_authorized false and nonempty source, date, scope and quote strings. Protect the plan and receipt from builders. The scheduler checks the recorded decision and its digest. Authentication of the approver remains the responsibility of the trusted operator or identity provider. A self-declared role in an untrusted plan cannot establish identity.

To withdraw the decision create a sibling file by appending .revoked to the decision filename. The next authority check stops progression. This does not undo earlier effects. An older alpha solution plan lacking the decision cannot be resumed as approved. Preserve its original journal and use a newly pinned verification-only plan against the frozen candidate, carrying forward prior repair usage. Ordinary tasks without a solution field are unaffected.

## Rechecking completed work

For a passing solution, status, decision recording and promotion recheck the owner decision, verifier and acceptance criteria, evaluate the report against the commit and attempt, and compare the resulting receipt with solution.json. Missing or inconsistent evidence blocks a new approval. The promotion callback repeats the receipt check before updating the destination. A previously obtained proposal key alone is insufficient.

## Checkpointed plan review

When a solution declares a review, the scheduler runs the pinned external host before starting a worker. It accepts up to 16 host responses within one 60-second review window bounded by the remaining run budget. A runnable response must have no failure or output. Every resume must retain the execution ID and advance the revision. A waiting, failed, inconsistent or missing result blocks admission. A completed finding must match the exact plan input and independent-review control.

Each call starts with a durable intent in plan-review. It binds the subject, input, previous execution and revision, and local component and release digests. After a successful call the scheduler records a digest of the exact host output. Recovery validates the recorded chain before resuming. An intent without a receipt requires operator reconciliation. Preserve the run and host state for inspection. Never delete the intent to force a retry. A completed decision includes all step digests. Status and integration decisions validate saved evidence without starting a reviewer. Pre-journal decisions retain their original single-response checks and do not establish artifact continuity.

The authenticated runtime validates signatures. Local artifact comparison detects replacement after the first observation. The trusted operator must verify the initial deployment and protect its files from modification. An admitted plan confirms the declared control. It supplies no human approval or permission to publish.

For the signed development test, unpack progress-replay.zip into an empty directory, verify its hashes, and set FG_REVIEW_FIXTURE to that absolute directory and FG_REVIEW_HOST to the authenticated Fastgentic host executable. From the engine directory run

```sh
cargo test --locked --test orchestration signed_reviewer_precedes_worker_and_replays -- --ignored --nocapture
```

The test uses synthetic owner receipts and a fixture worker. The missing-control and present-control plans use separate temporary repositories. Review decisions and replayed decisions appear on lines beginning with FG_REVIEW.

## Unresolved Fastgentic effects

An effect with an unknown outcome requires reconciliation before another attempt. The procurement verifier stops when a host output has failure `unknown-effect` or subscription `effects`. It records the affected execution and revision in protected evidence and returns mandatory BLOCKED cases. The coordinator also checks these two markers in the structured receipt inside an older finding's observed JSON string. Either marker overrides PASS and FAIL labels. Ordinary text mentioning effects has no special meaning.

When the solution reason is `effect reconciliation required`, retain the verifier report, provider records and execution journal. Inspect the exact execution and revision under independent operator authority. A missing purchase row alone does not establish that every effect was absent. Do not resubmit the request, reset attempts or edit the saved evidence. A completed technical reconciliation does not approve integration or release.

Before dispatching a queued solution repair the coordinator reassesses the previous reports, including failures queued on an older build. A missing receipt, changed diagnostic or unresolved effect stops dispatch. The original files remain intact. A denied retry can remain listed as pending. Consult run-status for gate_denied events and the operator reason.

The coordinator sets FORGEGENTIC_RECONCILIATION_DIR to a new reconciliation directory under each attempt. The procurement example creates it with mode 0700 and refuses to reuse it. It directs the execution store and business database there before running any flow. Inspect subject.json and, for an unresolved effect, blocked.json alongside state and business. The build sandbox and its development credentials are separate. Standalone use without this variable allocates a private temporary directory and reports its location on stderr. Move retained records to operator-controlled storage before any temporary-directory cleanup. Local permissions alone do not establish independent custody.
