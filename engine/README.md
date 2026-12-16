# Forgegentic Track B

This crate has two entry points. Running `forgegentic` without arguments evaluates one v1 workflow from stdin. Running `forgegentic run` executes a trusted task plan with sandboxed Codex CLI workers.

## Build and verify

Verified with stable Rust and Cargo 1.96.0 on macOS. The scheduler requires a Unix host with Git, the `sqlite3` CLI, and a configured `codex` executable on PATH. The live demonstration also requires Python 3. The workflow evaluator itself needs none of those executables.

Run from the Track B worktree root.

```sh
cargo fmt --manifest-path engine/Cargo.toml --all -- --check
cargo clippy --manifest-path engine/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path engine/Cargo.toml --locked
cargo build --manifest-path engine/Cargo.toml --locked
printf '%s\n' '{"version":1,"workflow":{"steps":[{"id":"review","kind":"approval","dependsOn":[]}]},"decisions":{}}' |
  engine/target/debug/forgegentic
```

The library function `forgegentic::evaluate(&serde_json::Value)` accepts a parsed request. Use `forgegentic::evaluate_json(&[u8])` for raw bytes so syntax, UTF-8 and duplicate object members are checked. The CLI writes a single JSON line and exits 0 for snapshots or 2 for protocol errors.

## Live Codex demonstration

Run the single worker first in a terminal where sandboxed `codex exec` already works. After its independent check passes, run the three-worker case.

```sh
sh engine/demo.sh one
sh engine/demo.sh three
```

If Codex reports `model_not_found`, pick an available model in Codex's `/model` menu, then specify its ID for a fresh demo run.

```sh
FORGEGENTIC_CODEX_MODEL='<available-model-id>' sh engine/demo.sh one engine/target/live-one-model
```

Expect one `passed` row in the first run and three in the second. The trusted verifier checks the exact file contents and worktree changes for each worker. Each demonstration leaves its database, logs and worktrees under `engine/target/live-one` or `engine/target/live-three`. Pass a fresh run directory as the second argument to start a new run. Reusing a directory resumes its recorded work.

```sh
sqlite3 engine/target/live-three/run.sqlite   'SELECT position, number, outcome FROM attempts ORDER BY position, number;'
```

The live checks passed on macOS after updating the Codex CLI. SQLite recorded one accepted attempt for the single-worker run and three accepted attempts for the parallel run. All three worker processes started before the first acceptance completed.

The integration tests use controlled Codex command doubles to check concurrent overlap, dependency blocking, retries, timeout and process-group cleanup, and recovery after abruptly killing the scheduler. One double exits successfully and prints that all checks passed. Its trusted check fails, retries exhaust, and the dependent task stays blocked.

## Plans and recovery

```sh
engine/target/debug/forgegentic run <git-repo> <plan.json> <run-directory>
```

The plan declares parallelism and ordered tasks. Each task has an ID, dependency IDs, a Codex prompt, a trusted acceptance command as an argument array, a maximum attempt count, and a shared worker and acceptance timeout in seconds. Set the optional task field `model` to override the configured Codex model. The demo generates complete examples.

The run pins the repository's committed HEAD and saves the plan in SQLite. Ready tasks start in manifest order in bounded batches. Dependency gates open after all prerequisites pass independent acceptance. Failed prerequisites block descendants. Every attempt starts from the pinned commit in a fresh detached worktree in a private mirror. Dependencies carry pass or fail state between tasks. To build on an earlier task's changes, review and commit those changes to the appropriate branch, then start a new run from that commit.

The trusted acceptance executable must have an absolute path. Keep verifier code and the run directory under operator control. Acceptance runs with the orchestrator's permissions and starts in the candidate worktree. Use trusted commands and base any execution of worker-modified code on the host's isolation policy. A worker must exit zero and acceptance must exit zero before the attempt can pass.

Run the same command again after a scheduler crash. A surviving supervisor retains the run lock until its bounded attempt finishes. Once the lock is free, the scheduler reconciles durable attempt outcomes with SQLite. An interrupted attempt without an outcome consumes one try. Attempts preserve their candidate worktrees and separate worker and acceptance logs for review. The worktree mirror and attempt artifacts are local to the run directory.

## Preparing Forgegentic's next generation

Use the verified single-worker and three-worker runs as the review gate. After review, pin a committed baseline and submit a plan of independent, owner-scoped changes. Give each task a verifier maintained outside its worker checkout that checks the allowed paths and the relevant acceptance commands. Review passing diffs from the detached trees before promotion. The coordinator owns shared contract edits and cross-track integration. Start dependent implementation from reviewed commits in a later run.
