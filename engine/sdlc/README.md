# Forgegentic development mission

The submit flow is the independent planning decision for a single integrated solution task. The scheduler runs the signed design reviewer first. An admitted finding permits submission to the durable Fastgentic wait. Only after a matching completion can the existing Forgegentic coordinator start the scoped Codex worker and mandatory verifier. A rejected, expired or unavailable decision cannot authorize a worker. The normal solution path without the optional mission field remains available.

The plan's tasks[0].solution.mission object requires absolute adapter and deployment paths, adapter_sha256, deployment_sha256 and application_sha256. Use a trusted plan outside the worker tree. The plan must also declare solution.review, the external owner contract decision and immutable criteria. The mission subject hashes the serialized plan, baseline and canonical repository. It is the idempotency key. A new repository path or changed plan creates a different subject. Keep the run directory and Fastgentic execution store together for recovery.

## Local adapter

In a disposable export of Fastgentic revision 7ad5b891256b8a725420f3c046db2c2d06e02876ac821c2d0c8c4dd0ebf81995, copy forgegentic_sdlc.rs into crates/host/examples. Build with the existing locked dependencies.

```sh
CARGO_PROFILE_DEV_DEBUG=0 cargo build --locked --offline -p fastgentic-host --example forgegentic_sdlc
```

Use the operator's authenticated CLI to initialize a local project in an empty directory. Replace application.json with this directory's flow. Run the following in the project.

```sh
fastgentic --json validate application.json
fastgentic --json build application.json -o application.wasm
fastgentic --json build infrastructure.json -o infrastructure.wasm
```

The trial deployment uses the signed submit route, the SQLite execution store and a unique state directory. Use the project's public trust roots. Keep private keys outside the handoff. The caller is coordinator with only invoke:submit. The reviewer is reviewer with only deliver:review. The adapter takes a deployment file and mission input file. Its identity is fixed to caller. Keep the separate event delivery channel under the authenticated reviewer's control.

## Recovery and inspection

Run forgegentic run REPO PLAN RUN_DIR. The first invocation exits nonzero while waiting and saves mission/waiting.json. Inspect forgegentic integration-status RUN_DIR and the exact plan, contract, criteria and reviewer finding. The following commands require the development source after alpha.4.

The operator independently verifies the reviewer's identity and provisions their Ed25519 public key at `$FORGEGENTIC_HOME/installed/reviewers/plan.pub`. Protect this directory from the requester and workers. Create a sibling `plan.pub.revoked` marker to withdraw authority. Missing or changed keys block authorization. The private key stays with the reviewer.

In the development build after alpha.6, the operator account must own the reviewers directory and the single regular key file. Use modes 0700 and 0600 respectively. Links and group or world write access are rejected. Provision one OpenSSH Ed25519 public key per file. For an enrolled checkout, the plan reviewer must use a different key from the extension owner. Different keys alone cannot establish that two people are acting independently.

Generate the requested decision and send the reviewer the complete plan and evidence with the exact request bytes.

```sh
forgegentic plan-decision-request "$RUN" approve "Reviewed the pinned plan" > request.json
```

Use reject for a refusal. The reviewer checks the execution, revision, plan subject, pins, choice and reason independently before signing on their own machine.

```sh
ssh-keygen -Y sign -f "$REVIEWER_PRIVATE_KEY" -n forgegentic-plan-v1 request.json
```

Return only the detached signature. The operator submits it and advances the mission.

```sh
forgegentic plan-decision "$RUN" request.json request.json.sig
forgegentic advance "$RUN"
```

Retry an interrupted delivery with the identical files. Forgegentic verifies the signed decision against the host event before proceeding. A plan decision grants no release authority. Local fixture keys exercise the protocol only. Independent human review remains pending.

## Bind an installed Studio idea to a mission

Use the installed development preview with an explicit Git root. Keep FORGEGENTIC_HOME fixed across launches. Register the workspace, submit the idea, review pending files and copy the idea ID from the local Studio API. Prepare a fresh plan outside the checkout using an operator-controlled solution template. The template controls the verifier, worker instructions, scope, approval and mandatory mission and review profiles. Treat incoming text as untrusted business data.

```sh
forgegentic studio-plan "$REPO" "$IDEA_ID" "$TEMPLATE" > "$NEW_PLAN"
forgegentic run "$REPO" "$NEW_PLAN" "$RUN"
forgegentic integration-status-summary "$RUN"
```

The plan binds a single active idea in the selected workspace. Its title, description and attachment metadata are presented to the worker as JSON. The engine checks original uploaded bytes and extracted files at each authority check. Approved document contents must be made available through the operator-selected input set if needed. Do not add upload directories to the worker's writable scope. Unrelated ideas can change independently. A changed idea or attachment requires a newly reviewed plan. The operator supplies the approved solution contract separately. A Studio submission cannot approve the contract or authorize publication.

After the independently authenticated decision, run forgegentic advance "$RUN". The status command exposes the linked Studio idea, the current task, the host receipt and the next action. The worker and reviewer remain subject to the existing integration gates.

## Correct a rejected plan

For an unbuilt local mission whose mandatory reviewer requested independent review, run `forgegentic revise-plan ORIGINAL_RUN > revised.json`. Review the diff. Run `forgegentic run REPO revised.json NEW_RUN` with the original repository and a fresh run directory. Keep the original journal accessible. Its decision, step outputs, signed reviewer deployment, contract, verifier and baseline must remain unchanged. A withdrawn original or stale link blocks the revision.

The command derives the control addition from the retained recommendation and records its decision digest. The resulting plan gets a new subject and a new Fastgentic human task. The old approval covers the contract only. A completed reviewer finding cannot stand in for a human decision. Do not edit the journal, reuse the old approval event or invoke the synthetic test driver to approve a real plan.

### Protected solution inputs

The development build after alpha.6 requires a separate regular file with one hard link for each of the owner decision, contract, acceptance criteria and verifier executable. Provision independent copies outside the checkout and run directory. A shared inode blocks dispatch and resume with the audit code `shared_solution_input`. The operator still controls write access and verifier isolation.

## Admit a signed Regentic workflow repair

This Unix integration needs Node 24 and a local Git checkout registered in installed Studio with `forgegentic dev --workspace "$REPO"`. Select the target product there. Use the same Forgegentic home for every command. The Regentic workspace is the source of the request. The Studio product is the destination.

The operator provisions two private regular files, mode 0600, in the checkout's installed Studio state directory. Set `STATE` to `$FORGEGENTIC_HOME/installed/local-studio/<sha256>`, where the hash covers the canonical checkout path bytes without a newline. The default Forgegentic home is `$XDG_STATE_HOME/forgegentic` or `~/.local/state/forgegentic`. Keep the state outside the checkout.

* `repair-receipt.pem` holds a dedicated Ed25519 private key in PEM format. Only the operator controls this key. Distribute its public key separately to receipt consumers.
* `repair-trust.json` pins one active enrollment. Independently verify all pins against operator records, the reviewed Regentic release, checkout and approved workflow scope. Never automatically enroll keys from an incoming report. The issuer, independent reviewer and receipt signer must be distinct. Encode public keys as 64 lowercase hexadecimal characters from the raw 32 bytes. Use Unix seconds for the validity limit.

```json
{
  "schema": "forgegentic.repair.trust.v1",
  "repository": "<canonical local checkout path>",
  "productId": "<Studio product ID>",
  "workspace": "<Regentic workspace ID>",
  "workflow": ".github/workflows/test.yml",
  "owner": "<approved Regentic owner digest>",
  "issuer": "<Regentic workspace public key>",
  "reviewer": "<reviewer public key>",
  "receiptKey": "<Forgegentic receipt public key>",
  "scope": "<approved Regentic scope digest>",
  "checker": "<approved Regentic checker digest>",
  "validUntil": 1800000000
}
```

Submit the complete approved report from Regentic's `repository-report` command. Keep a copy of the signed input for audit. The v1 contract covers the zero-budget default workflow permissions correction only. It validates the original finding, proposal, independent recommendation and owner-approved request against the trust file, Git HEAD, tree and workflow bytes. Expiry is the earlier of the operator deadline and 24 hours after collection. Removal or replacement of the enrollment blocks pending work. Reassess after a revision change.

```sh
forgegentic acceptance --workspace "$REPO" repair-intake "$REPORT" > receipt.json
forgegentic studio-missions "$REPO" "$PRODUCT_ID"
```

Verify the returned Ed25519 signature on the exact UTF-8 payload using the independently pinned receipt key. Check the SHA-256 digest, schema `forgegentic.repair.receipt.v1`, request and proposal hashes, workspace, product, repository, baseline, tree, path, evidence and expiry. Persist the idea and mission IDs. Replaying the same valid submission returns the same receipt. Conflicting requests for that proposal fail. A receipt proves admission to planning only. Query live status separately.

Use the approved solution template with the single exact workflow path in the task scope. Follow the normal independent review procedure above. The run directory is fixed per mission to prevent duplicate execution journals.

```sh
forgegentic studio-plan "$REPO" "$IDEA_ID" "$TEMPLATE" > "$NEW_PLAN"
forgegentic run "$REPO" "$NEW_PLAN" "$STATE/repair-runs/$MISSION_ID"
```

No build, review decision, source change or publication is authorized by intake. Operators must separately qualify the Fastgentic deployment, solution contract, criteria, reviewers and verification tools before execution.
