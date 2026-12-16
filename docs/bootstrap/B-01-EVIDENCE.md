# B-01 verification evidence

Verified on macOS on 2026-12-16 UTC. Track baselines are `d0a21d76e35a5aa001fc6bfa0c0d7d4188ebc0b4` (approved UI) and `b678ed4b2d4c4ee8e99c8b320b68f6c6d9f2669b` (engine). The merge commit used for the live demo candidates was `42a5e3a8b0ea4c638e6964947ece4ff770b80eca`. The integration changes do not modify Rust scheduler or evaluator code.

| Check | Independent result |
| --- | --- |
| Rust format, Clippy with warnings denied, locked tests, and locked release build | Passed on Rust/Cargo 1.96.0. Eight tests passed across wire and orchestration suites. |
| Dependency enforcement and independent acceptance | Controlled worker reported success and produced incorrect output. Both attempts failed independent checks and the dependent task remained blocked with zero attempts. |
| Recovery and timeout | The killed scheduler reconciled durable state, retried from a fresh checkout and ran the gated successor after acceptance. The timeout cleaned up the worker process group. |
| Prototype dependency install, build and unit tests | Passed on Node 24.18.0/npm 12.0.2. Thirteen tests passed. |
| Loopback bridge | All v1 golden responses matched. Malformed JSON/UTF-8 and oversized request behavior passed. |
| Browser review | Simulator and Rust-backed adapter each passed snapshot comparisons, keyboard controls, validation, refresh, lifecycle approval/rejection and next iteration. An aborted HTTP request exercised transport failure and retained the active snapshot. |
| Live Codex CLI 0.178.0 | Single worker passed on its first attempt. All three parallel workers passed independently on their first attempts, producing only their assigned demo file in each candidate. |

Live evidence from SQLite, worker event logs and the filesystem is preserved in the local ignored directory `.bootstrap/evidence.flJPwT/`. Its binary checksum is `360d3da9a1ca0d35d9fb9dd7458a382b494426e1880f448daf687c5949d37319`. The verifier checked exact bytes and worktree scope. Worker logs contain `thread.started` and `turn.completed` for each task. All three worker output files opened between 10:56:04.272 and 10:56:04.763 UTC. The first accepted outcome was recorded at 10:57:56.667 UTC. Orchestration tests separately proved concurrent worker overlap with a three-process barrier.

Build observations: npm skipped the optional `fsevents` install script under its install policy, and Vite reported upstream `lucide-react` directive warnings. Build and browser checks passed. The self-development pilot was prepared separately from these demos.
