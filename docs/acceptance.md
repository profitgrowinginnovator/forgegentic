# Studio acceptance checkpoints

Studio checks approved Gentics v1 `acceptance.json` attachments before starting a development worker. A normal project without a Gentics package continues through the usual build checks. Older unpinned package attachments need to be reattached. The verifier uses the approved attachment bytes, the original verification plan and the merge commit returned by GitHub. Prototype approval, successful checks and a merge cannot supply an owner decision.

One candidate can include the target package and its prerequisite specifications in any order. Studio resolves a single dependency chain using `previous` or the numbered R1–R5 sequence. Identical copies count once. Conflicting specifications, cycles and unrelated targets stop selection. An attached prerequisite pins its acceptance digest and still requires independent and owner approval for the verified merge.

When all discovery attempts time out, Studio can recover a complete draft from the same run. It checks the original revision, changed files, output size, schema and required design again. A recovered draft still needs the usual answers and prototype review. Cancellation or an independent check failure prevents timeout recovery.

For a blocked prerequisite, Studio follows recorded repair links to show current findings and active repairs. A replacement must have a matching merged PR, verified commit, repository and specification before it replaces an earlier failure in the message. The complete history remains available through `acceptance status`. Dispatch still requires the verified merge and both decisions on the same subject.

Use the same local operating-system account and Studio state directory as the trusted operator. For a workspace started with `--workspace`, pass the same flag after `acceptance`. Run the following commands with the installed Studio executable.

```sh
forgegentic acceptance list
forgegentic acceptance review /path/to/completed-bundle
forgegentic acceptance inspect SUBJECT
forgegentic acceptance owner SUBJECT
```

## Bind an approved contract

Use `forgegentic acceptance status` to find the exact merge ID and approved specification. After the owner approves the contract bytes, run `forgegentic acceptance bind-contract MERGE_ID FILE APPROVED_SHA256`. This records the contract digest and revision separately from the editable results. It grants no review or release approval. A repair with unchanged acceptance criteria can reuse that contract. The corrected merge still needs fresh tests, independent review and owner acceptance.

If the full collector reports a failed case, Studio lists the affected IDs even when diagnostic checks passed. The repair action rechecks the pull request and contract, preserves the diagnostic image and gives the worker the full findings. Failed cases cannot be accepted.

## Submit evidence for review

The operator submits a completed bundle. Place the approved `acceptance.json`, the exact contract bytes in `contract.md`, and the pre-decision Gentics v1 `evidence.json` in its root. Include the full GitHub repository URL and exact merge SHA in the candidate row. Artifact URIs must be relative regular files under the bundle, with byte lengths and SHA-256 hashes. Use the case IDs and expected results from the approved specification. Include all mandatory cases, commands, outputs, limitations, installation, regression, environment and supervision records.

Submission freezes the evidence, excluding any supplied review, and starts a separate ephemeral read-only Codex CLI review. Codex must be installed and authenticated. The reviewer sees a private copy of the evidence, so only submit data authorized for that reviewer. The verifier cannot grant owner approval. A launch failure leaves the subject pending. Resubmit identical files to retry a missing review. Decisions cannot be overwritten. After rejection, submit new evidence and review the new subject. Inspect the decision and perform the owner walkthrough, including any frontend UX review, before entering an explicit decision and rationale in the terminal.

This is a local operator trust boundary. Protect Studio state from other accounts and untrusted workers. Separate processes and create-only receipts do not protect against a malicious administrator or unrestricted code running as the operator.

## Validator SDK

Studio 1.0.8 and later include a signed validator. Startup, acceptance status and preflight verify its signature, component and evidence digests, engine version, runtime lock and expiry. Studio pins the release publisher on first use and preserves existing operator pins. Registration requires matching local FG acceptance. A fresh workspace without those decisions must import reviewed evidence before the SDK becomes eligible. Run `forgegentic acceptance status` to inspect the result.

For each release, prepare and sign the new qualification with the publisher workflow below. Replace only validator.wasm, compatibility.json, qualification.json and qualification.sig under deploy/local/validator. Keep private keys outside Git and CI. Packaging verifies the signed files against the pinned public key before embedding them. An expired or mismatched qualification fails packaging. The exact bundled component reuses the publisher's pre-signing inspection.

### External publisher

Install the trusted publisher's independently obtained raw Ed25519 public key as 64 lowercase hex characters in `acceptance/validator.pub` under Studio state. Keep this key outside project checkouts and reviewed attachments. Replacing or removing the trusted key invalidates qualifications from the previous key. Install a compatible wasm-tools on PATH (tested with 1.264.0).

```sh
forgegentic acceptance qualify-sdk /path/to/qualification
```

Supply four files in that directory.

* `validator.wasm` is a WebAssembly component exporting `fastgentic:runtime/application@0.1.0`.
* `compatibility.json` records the SDK digest in `sdk`, the runtime lock digest in `runtimeLock`, the exact Forgegentic version in `forgegentic`, the exported ABI in `abi`, and PASS for `status`, `componentSignatures` and `execution`. Include the verified host inspection under `inspection` with the component digest and ABI in its manifest.
* `qualification.json` uses schema `forgegentic.validator.v1`. Include `sdkVersion`, `forgegentic`, `fastgentic`, `runtimeLock` (SHA-256 of the bundled runtime-lock.json), `expires` (Unix milliseconds), `subject` (approved FG digest), `revision` (FG candidate SHA), and `sdk` and `compatibility` file references, each with uri, bytes and sha256.
* `qualification.sig` contains the publisher's detached Ed25519 signature over the exact qualification.json bytes, encoded as lowercase hex.

Studio validates component structure and exports before registration. Execution and component signature checks are attested by the signing authority. It never executes a submitted validator during registration. A new engine version or changed runtime lock requires fresh compatibility evidence.

## Resolve a blocked package

R1 needs the accepted FG mission and signed runtime qualification. R2 needs both of those and the exact R1 review candidate. R3 through R5 require the preceding accepted package. R4 also needs the FG qualification. Studio checks the original acceptance digest, merge ancestry and all four verification checks. The development attempt receives only the matching receipt and local SDK location. Keep local paths out of the product. After resolving the missing evidence, start the build again. Planned runs must retain the original receipt on resume.

For a previously accepted FG mission use `forgegentic acceptance import-fg DIR SHA256` with an independently verified digest of `accepted-evidence.json`. Supply that file, its original pre-decision `manifest.json`, `contract.md`, `acceptance.json` and the referenced evidence files named by SHA-256. Historical decisions stay tied to the original mission. Importing them grants no SDK compatibility or release approval.

## Merge and review in Studio 1.0.4

Open the merged idea in **Work → Review**. Studio reconciles earlier Studio-approved merges at startup as well as new merges. It checks the recorded operator approval, the source manifest, the approved specification, the four verification results and GitHub's merged head and destination. Look under the Studio state directory in `acceptance/merges/<key>`. The folder contains a merge receipt, a checklist of mandatory cases and the original acceptance specification in `bundle/acceptance.json`. A successful merge cannot establish that an acceptance case passed.

For unattended collection, configure `FORGEGENTIC_ACCEPTANCE_COLLECTOR` as the absolute path to an operator-installed executable outside project directories. Studio invokes it with the merge receipt path and the bundle directory as two arguments, without a shell. The executable runs as the operator, with a 15-minute timeout. Use a trusted runner that isolates the candidate, checks out the receipt revision and records actual test results. Keep credentials and signing keys out of the bundle. Only configure a collector for evidence authorized for the independent Codex reviewer.

Write `contract.md`, the referenced artifacts and either a complete pre-decision `evidence.json` or a `results.json` file. Write the result file last, atomically. For results, copy `repository`, `revision` and `acceptance_sha256` from the receipt. Supply the environment, operations, regression and supervision objects from the evidence schema. Use an object keyed by case ID for `cases`, with the same observed result, expected criterion, runner, attempt, status, limitations, commands, elapsed_ms and artifact references as in the full evidence format. Studio assembles the evidence manifest and adds the verified merge receipt. If no collector is configured, place the files in the displayed bundle directory and choose **Check acceptance evidence**.

Studio freezes valid evidence and starts a read-only independent review. Reopening the same subject reuses its decision. After independent approval, inspect the case results and reviewer rationale, complete the owner walkthrough and record the decision in Review. For changed evidence, replace the submitted results and remove the generated evidence.json from the working bundle before refreshing. Frozen subjects are immutable.

## Package and distribute a validator

The publisher needs the trusted public key, matching private key, approved FG subject and a completed compatibility run for this exact build and runtime lock. Set `FORGEGENTIC_WASM_TOOLS` to the absolute path of the trusted Fastgentic wasm-tools 1.264.0 executable if that version is unavailable on PATH.

Place validator.wasm and compatibility.json in the input directory. Add publisher.json with the approved FG subject, revision, sdkVersion and expires fields described above. With the Ed25519 PEM key held outside the input and distribution directories, run

```sh
FORGEGENTIC_SIGNING_KEY=/secure/publisher.pem forgegentic acceptance package-sdk INPUT NEW_OUTPUT
```

Distribute the four files in the new output directory together. Never distribute the private key. The publisher attests to actual execution and component signature verification. Packaging validates the report, accepted revision, component structure and ABI. Recipients independently pin the public key and run `forgegentic acceptance qualify-sdk NEW_OUTPUT` or set `FORGEGENTIC_VALIDATOR_BUNDLE` to the trusted distribution directory before starting Studio for automatic registration during preflight. A changed version requires a new compatibility run and signed distribution.

## Diagnose a blocked launch in 1.0.5

Run `forgegentic acceptance status` to see the active version, approved subjects, merge revisions, evidence directories, missing submissions, publisher key presence and SDK qualification results. File presence alone cannot establish acceptance. Inspect the independent and owner decisions and the qualification result. For a workspace-specific Studio, pass the same `--workspace` after `acceptance`.

A Studio upgrade can leave an older launcher on PATH. Use the active executable shown in the blocked build message if the shell command predates 1.0.5. Starting with the 1.0.5 bundled launcher, default-store acceptance commands follow a newer completed Studio update after checking its executable digest. Workspace-specific commands stay with the selected installation.

A blocked single-candidate launch retains its last reason across refresh. After supplying the missing evidence, retry the build to evaluate the latest records. Local readiness checks happen before automatic verifier setup and checkout. A successful local check still requires verification against the repository, merge and exact approved specification before dispatch.

## Run the R1 probes in 1.0.6

Use `forgegentic acceptance status` to find the R1 merge ID. The checkout must contain the exact recorded merge. The operator selects a local image built with the R1 verification dependencies, including vendored Rust crates, Chromium, Playwright and Fastgentic. Use the full immutable image ID, including the sha256 prefix. No Docker image is pulled.

```sh
forgegentic acceptance collect-r1 MERGE_ID ABSOLUTE_CHECKOUT IMAGE_DIGEST
```

For automatic collection on new R1 merges, set `FORGEGENTIC_R1_CHECKOUT` and `FORGEGENTIC_R1_IMAGE` before launching Studio. The checkout needs to contain the merge object before collection. A configured external collector takes precedence. Refresh **Work → Review** to see the saved observations. Use the command again to repeat a run. Studio retains earlier reports by digest.

The runner exports the pinned commit into a disposable, network-disabled Linux container without host mounts. It exercises migration, cross-interface state, a fresh amount boundary and invalid inputs, separate reviewer actions, replay, retry and restart. It also runs the project's code, functional, security and performance checks. Per-phase log hashes and byte counts are retained. Raw project logs are discarded because they can contain credentials. The diagnostic report records input and binary digests, actions and the actual outcome for each case. The probes do not certify the full acceptance specification. A successful probe remains BLOCKED for formal acceptance until the outstanding artifacts and review are supplied. For a failure, correct the product and verify a new merge. Successful evidence packages include the matching observation file in the frozen subject.

## Prepare SDK compatibility evidence

```sh
forgegentic acceptance prepare-sdk COMPONENTS FASTGENTIC_HOST NEW_OUTPUT
```

This profile uses the accepted FG dev.4 component layout, the locked Fastgentic 0.5.4 host and the trusted wasm-tools configured above. Keep the accepted `combined/infrastructure.wasm` and `combined/review-deployment.json` under COMPONENTS. With only `checker/application.wasm` and its original inspect.json, the probe runs a plan checker compatibility test. Its result is CHECKER_ONLY. Signing that result cannot qualify a solution validator.

For the solution profile, install the operator-reviewed `validator/application.wasm`, its verified Fastgentic inspect.json and a `validator/probes.json` in COMPONENTS. The supported profile is a grant-free validator exporting the Fastgentic application ABI, capability validator, contract forgegentic.validator@1. The probe specification contains sdkVersion, sha256 of the exact component and three objects named valid, missing and tampered. Each includes an input object and an independently chosen expected output object. Expected status must be PASS for valid and FAIL for both negative cases. Use synthetic test data because the compatibility file includes invocation inputs and results.

The probe runs the supplied component with a temporary deployment key and checks rejection of a corrupt signature. It never registers that key as a publisher. The publisher must review the output, choose an expiry time in publisher.json, then sign using package-sdk. Registration still requires the independently pinned publisher key and matching accepted FG history.

### Build and verify the validator

Use Node 24, the pinned Fastgentic distribution and host directory, the reviewed component fixtures containing combined/, and an unused output path. Set FORGEGENTIC_WASM_TOOLS to the qualified wasm-tools 1.264.0 executable. The build uses the offline Rust cache and nightly-2026-12-05 with wasm32-wasip3.

```sh
sh engine/extensions/build-validator.sh "$FG" "$LIB" "$FIXTURES" "$OUT"
forgegentic acceptance prepare-sdk "$OUT" "$LIB/fastgentic-host" "$DRAFT"
```

Review the independent expected hashes and the valid, missing and tampered case results before signing. The validator checks case membership and proof integrity. The verifier must still establish the actual behavior of the product and supply trusted expected hashes.

### Configure a project

An approved acceptance.json can define its own package and mandatory case IDs. For example, a shipping package can depend on an approved inventory merge in the same repository.

```json
{"schema":"gentics.acceptance.v1","package":"shipping","previous":"inventory","cases":[{"id":"dispatch","mandatory":true,"expected":"Stock decreases once"}]}
```

Omit previous for the first package. Custom packages require the signed validator. FG and R1 through R5 retain their legacy profiles. Configure FORGEGENTIC_ACCEPTANCE_COLLECTOR with a trusted executable that writes results.json for the exact merge and specification. Executables and trust keys are never selected by the project files.

### Repair a failed merge

After SDK qualification, open the original package review and choose **Build repair for failed checks**. Studio checks the current merge and observation, then starts a fresh candidate with the failed checks and original acceptance digest. Reverification carries the repair receipt forward. After the verified repair merges, Studio runs the configured collector for the new revision. The legacy offline runner reuses its pinned image. Passing probes still require full evidence, independent review and owner approval before R2.

## Automatic evidence recovery in 1.0.15

After a verified merge, Studio checks for a pinned contract and matching mandatory criteria. It uses the configured collector when present. Otherwise the installed Studio starts a read-only Codex evidence worker with the verified merge, GitHub commit and workflow receipts, available offline diagnostics and the signed validator compatibility run. The worker may reference only inventoried files. It cannot approve a release. Project-specific installation and verification that CI does not cover still require a trusted collector. Missing evidence keeps the package blocked.

The legacy R1 verifier retains the four offline logs with their digests. Its boundary test runs each fixture twice through each interface. Existing diagnostic records without logs can be rechecked against the original image. Other packages use their own acceptance criteria.

Studio retains the original subject and independent decision. Recovery uses a separate directory per attempt. A successful submission updates current-review.json and triggers independent review of the new subject. A blocked review can trigger one evidence retry. Use **Check acceptance evidence** after supplying missing evidence or restoring service access. The next package becomes eligible after independent approval and the owner's recorded walkthrough for the exact subject. Start or retry that build through Work.

A failed test can start one repair candidate for the currently approved idea. Review and deployment permissions remain unchanged. A missing receipt, a stopped idea or an already active repair does not trigger another automatic product change.

## Portable release evidence (1.0.18)

Release packaging downloads reviewed snapshots from the public
[Forgegentic](https://github.com/profitgrowinginnovator/forgegentic/tree/forgegentic-acceptance)
and [Regentic](https://github.com/profitgrowinginnovator/regentic/tree/forgegentic-acceptance)
branches. The package includes these records for offline recovery. Studio startup,
preflight and acceptance status import missing FG history through the digest-pinned
historical importer. A Regentic workspace restores its merge records at selection
or preflight. Existing local decisions and custom publisher keys take precedence.
A blocked review remains blocked. Check the same workspace with
`forgegentic acceptance status` after upgrading.

For a new snapshot, independently review the evidence for publication, including
recordings and source archives. Publish only reviewed evidence to the project's
forgegentic-acceptance branch. Update the commit pins in deploy/local/package-acceptance.mjs
and the independently checked content digests and expected outcomes in the runtime
and packaging checks. Moving branch heads cannot change a shipped decision.
Do not upload signing keys or the entire Studio state. This is release-time
distribution, separate from live workspace history.
