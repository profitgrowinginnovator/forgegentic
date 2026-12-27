# Studio updates

As the local operator I want to see which Studio is serving my workspace, choose a compatible release and reconnect to the same work without approving a mission or deployment. FG-03 revision 1 was approved on 2026-12-23. Publication alone cannot authorize installation.

## Operator workflow

1. Start a local bundled Studio. The header shows the running Studio version. **Check for updates** opens the running engine and disk identities, executable, managed update directory, platform, release channel and official release notes. Source servers and external runtimes give guidance only.
2. Save unfinished edits. If missions are active, choose **Defer**. Leave the tab open to receive a fresh offer after work finishes. No approval is queued.
3. Check the version and GitHub link before choosing **Update and restart**. A newer executable already at the running path must match the official artifact before **Restart to update** appears. The check may fetch the release archive for byte comparison. This path skips binstall.
4. After the health check, reload the updated interface when ready. The client keeps the existing page until you choose to reload, preserving unsaved form fields. If Studio cannot reconnect, inspect the private installed Studio directory under `local-upgrades/update.json`. Check for a running listener and the state lock before starting Studio again. An unconfirmed rollback needs operator review.

The installation uses the existing managed Studio pointer and a private directory per executable on macOS, GNU Linux including Ubuntu, and Windows, for x64 and arm64. The original shell CLI stays in place. The managed engine can therefore differ from the CLI on PATH. Cargo home detection identifies the location. It does not prove which installer originally wrote a file.

The local cargo-binstall executable must be in the user's Cargo bin directory with a matching crates.io installation record. Studio 1.0.3 recognizes official Cargo Binstall 1.25.3 per-platform binaries from the six macOS, Windows and GNU/Linux release archives. For other builds, set `FORGEGENTIC_BINSTALL_SHA256` in the launch environment to the independently authenticated executable digest. An explicit pin takes precedence, including when it does not match. Verify the publisher or your organization's approved distribution before recording this pin. A checksum computed from an unknown executable alone cannot establish trust. Unix directories and files must be owner controlled. Missing evidence blocks installation. No administrator access, shell, quick-install or source build is requested.

Only stable crates.io entries with a matching official GitHub tag, target archive and SHA-256 digest qualify. Publication mismatch blocks an offer. The worker compares the staged executable to the digest-verified archive and requires the version, target and storage generation marker before executing the identity probe. Keep the storage generation in `engine/src/main.rs` current. Increment it before introducing incompatible writes. Unknown generations are blocked. The restart supervisor retains the former executable, checks the frontend asset, engine identity, data root, workspace fingerprint and approved attachments, then switches the pointer. It attempts rollback once. This protocol assumes storage-compatible releases and does not restore arbitrary database migrations. Historical idea deployment receipts remain readable. A generic update does not infer which idea or release revision it implements.

## Acceptance and replay

The existing dependency image uses Rust 1.96 and Node 24. Run each tracked script from the frozen root under the offline verifier with writable /work and /tmp. The scripts use the shared dependency cache and build tree. Native replay requires Node 24, Rust, tar, cached dependencies and loopback access.

| Story | Expected evidence | Check |
| --- | --- | --- |
| FG3-A to C | Running, different and unknown identities, accessible check action, stable numeric selection, no writes or launch on cancellation | `forgegentic.verify/code.sh` runs StudioUpdates.test.tsx and studio-updates.test.mjs |
| FG3-D, G, H | Approved 0.8.9 to 0.8.10 fixture, pinned executable trace, matching startup identity, second listener refused, unchanged history and approved attachment bytes, forced startup failure restores 0.8.9 | `forgegentic.verify/functional.sh` builds the frontend and runs `node apps/prototype/update-smoke.mjs` with isolated bundled Rust executables, a compiled fixture installer and intercepted release responses |
| FG3-E, I | Active mission blocks approval, deferral prompts again, double approval starts one worker, source checkout stays untouched | Focused UI and transaction tests in code.sh |
| FG3-F, G | Reject foreign origins, unpinned installer, wrong artifact, stale approval, offline metadata, missing executable, permission failure and incompatible storage | `forgegentic.verify/security.sh` runs the security cases and existing approval boundaries |
| FG3-J | Replay discovery, persistence, local upgrade, release, wire and orchestration tests. Check 200 selections across 250 releases in under 3000 ms, always choosing 1.0.248 | functional.sh and `forgegentic.verify/performance.sh` |

For independent native acceptance run `npm --prefix apps/prototype run build` and `node apps/prototype/update-smoke.mjs` in each isolated platform checkout. Record platform, exact candidate, tool versions, installer trace, health, state comparison, elapsed time, cost and reviewer verdict. Also test real publisher artifacts and a verified installer on disposable installs before release. A passing Linux fixture cannot establish native macOS or Windows behavior.

## Candidate evidence

Detached baseline `0389bc4097ff75c876af52c8f5c53cef80f5eb584b948eff19e5caf720b0f1f8`, uncommitted candidate, macOS arm64, CLI 0.3.16, cargo-binstall 1.25.3, Node 24.18.0 and Rust 1.96.0. The live Studio was never replaced.

- Rust formatting, Clippy with warnings denied, 9 unit tests, 9 orchestration tests and 3 wire tests passed. Orchestration took 22.52 s and wire took 0.35 s.
- Frontend production build and 17 focused tests passed. The full frontend replay took 7.53 s with 77 passes and two listener failures. The same two tests failed on the baseline with loopback EPERM.
- The isolated 0.8.9 and 0.8.10 binaries built and passed identity checks. Loopback EPERM stopped the smoke test before installation. No native health or rollback result is claimed. Simulated restart and rollback passed. The selection workload took 35 ms.
- Docker daemon access was denied. The four complete container runs, real registry and installer exercise, Linux and Windows native runs and independent review remain outstanding. Cost is unknown. Promotion is on hold pending successful replay and separate operator approval.

### Replay on ae1d5e460507ac77cb9a3968c34a7ce623186fcccdc7f5aeb1a0fad9ca086eeb

The 26-path patch passed a reverse applicability check immediately after replay. On macOS arm64 (package 0.3.17, Rust 1.96.0, Node 24.18.0), local equivalents of the verification commands used offline caches, a temporary target directory and cleared inherited Studio settings.

- Code and security checks passed, including 9 Rust unit tests and 17 focused update tests. Wire passed 3 cases in 0.56 s and orchestration passed 9 in 23.50 s. All five performance thresholds passed, including 200 release selections in 58 ms against 3000 ms.
- The production build and archive checks passed. The frontend suite passed 84 of 86. Both restart listener tests and the isolated smoke run after building 0.8.9 and 0.8.10 encountered loopback EPERM. Installer, health, recovery and persisted state across live restart remain unverified. Browser launch approval was unavailable.
- The dependency image now uses slim Rust, host-target crates and removes redundant caches in the fetch layer. Docker access was denied, so storage savings and offline Linux execution are unconfirmed. Rerun all four verification scripts in Studio and the native matrix above before promotion. Cost unknown. Independent review and operator approval pending.
