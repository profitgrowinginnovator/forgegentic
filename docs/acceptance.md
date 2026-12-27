# Studio acceptance checkpoints

Studio checks approved Gentics v1 `acceptance.json` attachments before starting a development worker. A normal project without a Gentics package continues through the usual build checks. Older unpinned package attachments need to be reattached. The verifier uses the approved attachment bytes, the original verification plan and the merge commit returned by GitHub. Prototype approval, successful checks and a merge cannot supply an owner decision.

Use the same local operating-system account and Studio state directory as the trusted operator. For a workspace started with `--workspace`, pass the same flag after `acceptance`. Run the following commands with the installed Studio executable.

```sh
forgegentic acceptance list
forgegentic acceptance review /path/to/completed-bundle
forgegentic acceptance inspect SUBJECT
forgegentic acceptance owner SUBJECT
```

## Submit evidence for review

The operator submits a completed bundle. Place the approved `acceptance.json`, the exact contract bytes in `contract.md`, and the pre-decision Gentics v1 `evidence.json` in its root. Include the full GitHub repository URL and exact merge SHA in the candidate row. Artifact URIs must be relative regular files under the bundle, with byte lengths and SHA-256 hashes. Use the case IDs and expected results from the approved specification. Include all mandatory cases, commands, outputs, limitations, installation, regression, environment and supervision records.

Submission freezes the evidence, excluding any supplied review, and starts a separate ephemeral read-only Codex CLI review. Codex must be installed and authenticated. The reviewer sees a private copy of the evidence, so only submit data authorized for that reviewer. The verifier cannot grant owner approval. A launch failure leaves the subject pending. Resubmit identical files to retry a missing review. Decisions cannot be overwritten. After rejection, submit new evidence and review the new subject. Inspect the decision and perform the owner walkthrough, including any frontend UX review, before entering an explicit decision and rationale in the terminal.

This is a local operator trust boundary. Protect Studio state from other accounts and untrusted workers. Separate processes and create-only receipts do not protect against a malicious administrator or unrestricted code running as the operator.

## Validator SDK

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
