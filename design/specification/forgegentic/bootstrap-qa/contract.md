# WP-001 independent QA contract, revision 2

ROLE-QA handoff for TC-001, TC-002 and TC-013 revision 1. Source baseline is `cf5f8159600961b9501e5119e30b0e0b3c48639a920a25ff83c1a5003a0b093b`. The following Rust interface is the proposed freeze for WP-002 and WP-003. Trusted admission is pending.

## Rust interface

WP-002 owns `engine/src/specification/**` with entrypoint `mod.rs`. Types, variants, fields and methods shown below are public. The harness imports the module directly as a sibling and consumes these signatures. `Graph`, `Artifact` and `Diagnostic` implement `Debug`. Compared enums implement `Debug + PartialEq + Eq`.

~~~rust
use std::path::{Path, PathBuf};

pub struct Artifact {
    pub id: String,
    pub path: PathBuf,
    pub revision: u64,
    pub status: String,
    pub body: String,
    pub sha256: String,
}
pub struct Diagnostic {
    pub kind: ErrorKind,
    pub path: PathBuf,
}
pub enum ErrorKind {
    MalformedFrontMatter, DuplicateKey, InvalidMetadata, UnsafePath,
    DuplicateId, MissingTarget, InvalidEdge, DependencyCycle, InputTooLarge,
}
pub fn parse_artifact(path: &Path, bytes: &[u8]) -> Result<Artifact, Diagnostic>;

pub enum ImpactLevel { Required, Suggested }
pub struct Impact {
    pub id: String,
    pub level: ImpactLevel,
    pub reason_path: Vec<String>,
}
impl Graph {
    pub fn build(inputs: &[(&Path, &[u8])]) -> Result<Self, Diagnostic>;
    pub fn replace(&mut self, inputs: &[(&Path, &[u8])]) -> Result<(), Diagnostic>;
    pub fn ids(&self) -> Vec<String>;
    pub fn impact(&self, previous: &Self) -> Vec<Impact>;
}
~~~

Parse UTF-8 Markdown with an opening `---` at byte zero, an entire JSON object and a closing `---` on its own line. Accept LF and CRLF with exact body and input bytes preserved. Reject invalid UTF-8, ill-formed JSON, non-object roots and absent fences as malformed front matter. Reject repeated JSON names, including equivalent escaped names, before metadata conversion. Validate required fields, supported version and all field constraints against the tracked schema. Bound each artifact to 1 MiB and each graph to 4096 inputs for this proposed profile. Return lowercase SHA-256 of the full input, including delimiters and line endings.

Paths are canonical repository-relative names. Reject absolute paths, empty names, dot or parent segments, backslashes and drive prefixes. The byte API performs zero filesystem reads. The later filesystem loader must independently reject symlink escapes before reading bytes.

Validate the directed relationship table in SPEC-FORMAT and derive inverse edges. Validate criteria against the verified stories and require test coverage for declared acceptance IDs. Duplicate metadata references are invalid metadata. Duplicate IDs identify the second file in input order. Missing or mistyped references identify the source. Cycle diagnostics identify a participating file. Build stages a complete graph and replace only publishes successful validation. IDs and impact entries sort lexically by ID. Compare IDs and exact digests. Reason paths list artifact IDs from the change to the affected artifact. Traverse inverse prerequisite edges and link affected stories to tests. Required revalidation takes precedence over suggested review, and unrelated artifacts are omitted. For multiple eligible paths prefer the shortest with lexical tie-breaking within the selected level.

WP-003 owns `engine/src/mandate/**` with entrypoint `mod.rs`. It exposes a pure local admission check. The trusted caller supplies already authenticated receipt values and the current revocation state. It performs no process, clock, filesystem or network calls.

~~~rust
pub struct Budget {
    pub workers: u32,
    pub attempts: u32,
    pub attempt_seconds: u64,
    pub worker_seconds: u64,
}
pub struct Request {
    pub repository: String,
    pub baseline: String,
    pub stable_sha256: String,
    pub spec_sha256: String,
    pub spec_revision: u64,
    pub package: String,
    pub destination: String,
    pub paths: Vec<String>,
    pub verifier_sha256: String,
    pub budget: Budget,
}
pub struct Mandate {
    pub scope: Request,
    pub expires_at: u64,
    pub revoked: bool,
}
pub enum Refusal {
    Missing, Revoked, Expired, Repository, Baseline, Specification,
    Package, Destination, Scope, Verifier, Budget,
}
pub fn admit(mandate: Option<&Mandate>, request: &Request, now: u64) -> Result<(), Refusal>;
~~~

`Request` and `Budget` implement `Debug`. `Refusal` implements `Debug + PartialEq + Eq`. Time is UTC Unix seconds and expiry is exclusive. Check missing, revoked and expired first, in that order, then repository, baseline commit and Stable digest, spec digest and revision, package, destination, path scope, verifier and budget in that order. Identities are exact canonical strings. This SHA-256 repository requires the full 64-character lowercase hexadecimal baseline commit shown above. A reusable module may support canonical 40-character SHA-1 and 64-character SHA-256 IDs. Admission must compare the entire requested ID with the authenticated full ID for the repository and reject abbreviations and mismatches. Digests are 64 lowercase hexadecimal characters. The profile covers one package and one full local candidate ref per receipt. The trusted caller establishes protected refs and paths and authenticates the owner, capabilities and verifier before passing receipt values. Requested paths must be a nonempty subset of individually approved canonical file paths. Reject malformed scope and request paths before membership comparison. Budget fields must be positive and individually at or below the corresponding approved maxima. Runtime checks must supply projected aggregate consumption and check fresh authority at plan admission, dispatch and publication. The harness uses the actual baseline with otherwise synthetic identities and authority and exercises only the pure decision.

## Coverage and test admission

`cases.json` maps nine executable tests to acceptance criteria. Fixture bytes, edits, path names and simulated clock values live in `harness.rs`. The executable checks cover parsing, digest and rename stability, diagnostic paths, atomic rejection of duplicate IDs, directed dependency impact and decision-level mandate refusal. Before integrated acceptance, add independently admitted checks for size and input-count boundaries, CRLF and invalid UTF-8, filesystem symlink containment, full-pack rebuild and deterministic graph output, parent and criterion validation, multi-hop and suggested impact, role and receipt authentication, stale authority races and absence of dispatch or publication side effects. Module results alone establish partial criterion coverage.

The trusted controller freezes the contract, manifest, harness, specification inputs, toolchain and verifier profile in an operator-controlled location outside both workers’ writable roots. Verify actual frozen candidate commits and disjoint scopes before execution. Run in an isolated verifier with no credentials or network and read-only trusted inputs. Reject candidate changes to the oracle, fixture or profile. Record baseline and candidate SHAs, test and criterion IDs, spec revisions and digests, oracle and fixture digests, exact toolchain, invocation, configuration, verifier identity, UTC times, exit status, full logs, assertion counts and verdict. Missing, skipped, weakened or unexpected evidence blocks admission.

### Studio regression admission

Freeze executable Studio checks and their fixture and configuration digests before implementation admission. Run the same revision on the Next baseline, integrated WP-004, WP-008 and promotion candidates. Use deterministic browser scenarios for UI transitions and a real isolated Docker build/verify fixture for execution and failure gating. Capture browser traces and check logs separately, alongside any real Stable-dispatched self-build and required target-platform evidence.

| Criterion | Required observation |
| --- | --- |
| SR-01 | Add a workspace, switch among ideas, save discovery answers, reload and continue to Prototype with answers intact. |
| SR-02 | Open a generated interactive prototype. Approval stays disabled until walkthrough evidence exists for the current revision and resets on revision change. |
| SR-03 | One approval starts a connected-workspace build with checks prepared automatically, without manual plan, path or verifier configuration. |
| SR-04 | Build shows changed files and named work. Verify stays disabled through development and retry. Verification shows live output and per-check results. |
| SR-05 | Code, functional, security and performance checks each report against the frozen commit. Inject a failure and a missing result, require later checks to run after failure and keep Review and publishing blocked in both cases. |
| SR-06 | Passing all checks unlocks Review. Publishing requires exact tested-commit authorization. Deploy requires release approval and Operate requires deployment evidence. |

Studio executable oracles, admission, and run evidence remain pending.

## Fail-before and subsequent verification

At baseline, run each selector independently from this directory. A missing candidate module must produce a nonzero compile result. A toolchain or dependency failure is an infrastructure blocker. A missing-module failure demonstrates the interface is absent and provides no behavioral failure evidence.

~~~sh
rustc --edition=2024 --test --emit=metadata --cfg spec_core harness.rs -o /dev/null
rustc --edition=2024 --test --emit=metadata --cfg mandate_core harness.rs -o /dev/null
~~~

For a candidate run, the verifier prepares a disposable crate from the baseline engine `Cargo.toml` and `Cargo.lock`. Copy the trusted harness to `src/lib.rs` and only the selected frozen module subtree to `src/specification/` or `src/mandate/`. Keep the baseline manifest and lock bytes intact. Exclude the engine build script, application and candidate tests outside the selected subtree. The invocation below compiles and executes tests directly against the copied manifest. Run each independently with the corresponding selector substituted. Record missing cached dependencies as a blocker.

~~~sh
RUSTFLAGS="--cfg spec_core --check-cfg=cfg(spec_core,mandate_core)" cargo test --manifest-path "$manifest" --lib --locked --offline -- --test-threads=1
~~~

Require all five specification tests and all four mandate tests, with zero ignored tests. Repeat both against the integrated commit in the same isolated environment.

## Actual evidence

Initial worktree was clean and detached at the pinned baseline. With rustc 1.96.0 (ac68faa20 2026-05-25), each fail-before command exited 1 with a missing module file diagnostic for its own entrypoint. The fixture manifest was checked as JSON with three TC-001, two TC-002 and four TC-013 records corresponding to harness functions. No candidate module, behavior verdict, Studio run or external admission was observed.

### SHA-256 inputs for admission

- `f490c97436a5cc601b6f0550ab4ac868ed218bca502f8e5f116e0727a769608a`  `harness.rs`
- `24c05f0d4fa7b11647115b5990566a32f6121e0f70728a6abc7a0b06fde09963`  `cases.json`
- `776749aa8b50393d7e68ce46c3c490fa8df0b9e09bceab1f8572a1c5742ff9e8`  `../SPEC-FORMAT.md`
- `279dc1d06a939c78af4e58cb13a27bc6c94b1ca9ed79a821f4429bc225481992`  `../artifact-contract.schema.json`
- `5077c0e8c0bc49f7ab3367ee78d35f7490127b5e066a4fdcfc295b19b134e7aa`  `../STUDIO-REGRESSION.md`
- `9cc0efb3fd054369adee93e5bda6b338c8f8b8187d171cf3151778bc79642ba7`  `../test-cases/TC-001-artifact-format.md`
- `4cd22733f268fb41a55bb5aab27fb1fd9ce76c8fc45800c3d876e8014bf4b4f5`  `../test-cases/TC-002-dependency-graph.md`
- `c57ddad6894c0a28dd1860839f53c1617a468153aee5b4f1abae5ffc5effdb50`  `../test-cases/TC-013-standing-mandate.md`
