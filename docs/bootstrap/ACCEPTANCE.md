# Acceptance criteria

Run each section from the root of the relevant track worktree. Review committed paths with `git diff --name-only master...HEAD` while the coordinator branch still points to the common foundation. Review local changes separately with `git status --short`. The branch diff must contain only the track's owned paths.

## Track A

1. From `apps/prototype/`, run `npm ci`, `npm run build`, and `npm test`. All must exit 0. The tests read every shared golden request and deep-compare the entire response.
2. From the same directory, run `npm run dev -- --host 127.0.0.1`. Open the loopback URL printed by Vite. The initial screen displays the five steps in source order, their dependencies, and the `waiting` case's states and event order.
3. Approve `gate` and compare every state and event with the `approve` case. Reset, reject `gate`, and compare with the `reject` case. Reset again and check that the initial snapshot is restored.
4. Apply a workflow with a single task and no dependencies. It completes immediately. Apply malformed JSON and then a cyclic workflow. In both cases the UI shows the corresponding error and retains the valid snapshot.
5. Verify that controls work with the keyboard and that approval actions appear only on awaiting gates. A browser refresh returns to the initial example.

## Track B

From the track worktree root, run:

```sh
cargo fmt --manifest-path engine/Cargo.toml --all -- --check
cargo clippy --manifest-path engine/Cargo.toml --all-targets --locked -- -D warnings
cargo test --manifest-path engine/Cargo.toml --locked
cargo build --manifest-path engine/Cargo.toml --locked
```

All commands must exit 0. CLI integration tests must read each shared golden case, pipe the request to the actual executable, and verify its exit code and complete stdout response. Include malformed JSON, invalid UTF-8, duplicate object members, unknown fields, unknown/duplicate dependencies, and decisions targeting tasks. On every tested path stdout is exactly one response with a trailing newline. Repeated valid requests produce byte-identical stdout.

A reviewer can also exercise the built executable directly:

```sh
printf '%s\n' '{"version":1,"workflow":{"steps":[{"id":"review","kind":"approval","dependsOn":[]}]},"decisions":{}}' | engine/target/debug/forgentic
```

Expect exit 0 and a `waiting` result with one `awaiting_approval` step and its event at sequence 1. This executable path assumes Cargo's default target directory.
