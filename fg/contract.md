# Procurement Review · draft 1 · awaiting owner decision

Deliver a local Fastgentic application in a fresh isolated repository through one Forgegentic mission. Demonstrate correct review routing, recovery and bounded autonomous repair. Exclude payment, outbound application traffic, live procurement data and production deployment.

## Observable journeys

1. A requester submits a fresh request ID and an integer amount in GBP pence. Validate inputs before persisting a request. Store request ID, amount, requester identity, status and revision in qualified provider-backed records. Derive roles from the host. The agent proposes a rationale from the supplied threshold policy via a local provider. Its output cannot authorize a transition.
2. After validation, 99999 pence can complete without review. At 100000 and 100001 pence persist a pending decision. The deterministic rule is amount >= 100000. Require an independent reviewer for the current revision. Reject self-approval and stale decisions without protected state changes. Record actor, revision, decision and reason.
3. Restart while pending. The same reviewer task and input pins survive. An authorized reviewer completes it once. Replay submission and decision with the same idempotency keys. No duplicate record, decision or effect. Revoke access before resume and require renewed authorization.
4. A separately controlled harness uses fresh synthetic IDs and amounts through the real interface. Seed a threshold comparison defect only in an isolated candidate. Capture failing boundary evidence, automatic repair and passing rerun with unchanged criteria. Retain the original failure. No manual code changes during this trial.

## Delivery and recovery

FG-01 precedes FG-02 and FG-03. FG-04 depends on FG-03. FG-05 joins durable execution and signed verification. FG-06 requires all preceding gates. Use the [queue](QUEUE.md) for FG-A01 through FG-A09 including numeric limits. Bind acceptance.json SHA-256 `fc45a2088810a14be90c43f13142c94b20987abc03360df4bf7d4dd790e42874` and ZIP SHA-256 `6e35086cb364812e276fbc13d4ca321de5a1ae7d8ab93b1005bd6473d1f3abda`. Freeze the independent oracle outside builder control before build.

Use one coordinator, two working days, at most two implementers, three repair attempts per root cause, existing subscriptions and no additional paid infrastructure. Stop on exhaustion or unavailable mandatory checks. Record costs or explain unknown values. Preserve existing installed Studio and prior workflows. Prove a signed macOS ARM preview in a clean prefix, journal replay, extension rollback, unchanged host digest and blocked release on verifier loss. Target a walkthrough within 30 minutes. Keep owner and independent decisions separate and bound to one frozen subject.

Runtime availability, local model support, signing and independent runner access remain unverified. A missing capability blocks the dependent step. Changing this contract requires fresh approval.
