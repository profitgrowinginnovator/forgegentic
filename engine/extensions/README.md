# Fastgentic lifecycle components

These Rust WASI Preview 3 guests use the Fastgentic runtime and definition worlds from profitgrowinginnovator/fastgentic at e5a9781e153ffcff676d132a0c7bcfe1a305ca76deadaa1f4818cc8b127c93bc. The vendored WIT files retain the [upstream license](wit/LICENSE). Do not substitute the checkout for a qualified host. Confirm ABI compatibility on each runtime release.

The checker reports presence of a required plan control. The reviewer invokes the checker through a host grant and rejects divergent findings. The collector measures the invocation payload. All three hash the exact invocation bytes. For the 0.5.3 JSON CLI, those bytes use pretty JSON with one final LF. No component receives a caller-supplied role or permission. This narrow plan definition checks declared control presence only. A separate independent verifier must exercise implementation behavior.

## Local qualification

From the integration checkout on Apple Silicon, provide the authenticated executable at FG and its unpacked libexec/fastgentic directory at LIB. Use a disposable HOME and a new absolute WORK directory. The release supplies wasm-tools 1.264 and WAC. The examples below create local development keys. Keep the generated projects private.

```bash
set -eu
mkdir -p "$WORK"
export HOME_FOR_TRIAL="$WORK/home"
mkdir -p "$HOME_FOR_TRIAL"
fastgentic_trial() {
  HOME="$HOME_FOR_TRIAL" XDG_CACHE_HOME="$HOME_FOR_TRIAL/.cache" "$FG" "$@"
}
root="$PWD"
manifest="$root/engine/Cargo.toml"
guests="$root/engine/extensions/target/guests"
mkdir -p "$guests"
for role in checker collector reviewer; do
  cargo +nightly-2026-12-05-aarch64-apple-darwin build --locked --offline \
    --manifest-path engine/extensions/Cargo.toml --target wasm32-wasip3 --features "$role"
  "$LIB"/tools/wasm-tools-*/wasm-tools strip \
    engine/extensions/target/wasm32-wasip3/debug/forgegentic-lifecycle.wasm -o "$guests/$role.wasm"
done
for project in lifecycle checker collector reviewer; do
  fastgentic_trial init "$WORK/$project"
  roles=(checker collector reviewer)
  selection=()
  if [ "$project" != lifecycle ]; then
    roles=("$project")
    selection=(--only "$project")
  fi
  cargo run --locked --manifest-path "$manifest" --example lifecycle_registry -- \
    "$WORK/$project" "$LIB/registry" "$guests" "${selection[@]}"
  (
    cd "$WORK/$project"
    fastgentic_trial --json validate application.json
    fastgentic_trial --json build application.json -o application.wasm > build.log
    fastgentic_trial --json inspect application.wasm > inspect.json
    fastgentic_trial --json run application.wasm > service.log 2>&1 &
    pid=$!
    trap 'fastgentic_trial stop || true' EXIT
    for i in {1..90}; do
      [ -S .fastgentic/service.sock ] && break
      kill -0 "$pid"
      sleep 1
    done
    test -S .fastgentic/service.sock
    for role in "${roles[@]}"; do
      for scenario in missing present; do
        fastgentic_trial --json invoke "forgegentic.$role" --input "$scenario.json" > "$role-$scenario.log"
      done
    done
    fastgentic_trial stop
    wait "$pid"
    trap - EXIT
  )
done
cargo run --locked --manifest-path "$manifest" --example check_lifecycle -- "$WORK"
```

Each role has its own public application in the focused run. The reviewer also needs a private checker route. The combined run uses the compiler's WAC composition. Never combine the independent acceptance authority with builder grants. The comparison checks 12 distinct execution receipts, role dependency pins, payload digests and exact outputs. Keep signed artifacts, release manifests, public trust data and logs for review. Exclude private keys, generated runtime caches and raw worker transcripts.

## Offline host admission

Use the local development handoff's runtime-replay.zip in a fresh directory. Authenticate the host against the baseline separately and inspect the profile before running it. This profile contains a public development key and synthetic identities. Its execution store mount is replaced with a fresh temporary directory for each invocation. Keep this profile out of production trust stores.

```bash
unzip "$HANDOFF/runtime-replay.zip" -d "$WORK/replay"
(cd "$WORK/replay" && shasum -a 256 -c SHA256SUMS)
cargo run --locked --manifest-path engine/Cargo.toml --example runtime_admission -- \
  "$LIB/fastgentic-host" "$WORK/replay" > "$WORK/admission.ndjson"
```

The control must return the exact input digest and missing-control recommendation. Inspect all ten lines. Five artifact and signature cases must return the expected admission errors with an empty state directory. The identity case must report scope denial. The three constrained profiles test whether completion was prevented. Inspect the actual failure stage and cause before crediting a resource limit. A store activation failure cannot establish guest-level enforcement. Directory entry counts alone cannot establish absence of effects or prove when instantiation occurred.

## Checkpointed reviewer

Build with the progress feature in place of reviewer for this variant. The reviewer binds its parsed and checked checkpoints to the SHA-256 of the original input. It dispatches the checker under stable per-stage effect IDs. Finalization uses recheck-plan so a previous check-plan receipt cannot mask a changed document. The synthetic await-evidence control exercises a blocked wait for cancellation. Keep this variant confined to development.

Extract progress-replay.zip in an empty directory. Verify the outer handoff manifest and the extracted SHA256SUMS, then run the following from the extracted directory with the authenticated 0.5.3 host.

```sh
node "$HANDOFF/replay-progress.mjs" "$LIB/fastgentic-host"
```

Each process uses its own temporary execution store. The driver reads the persisted checkpoints via read-only SQLite and checks their input digests before resuming or cancelling. This measures overlap of two host invocations and time to cancel a persisted wait, including CLI startup. It does not establish simultaneous guest CPU execution, same-store concurrency or interruption during CPU-bound work.

## Document-backed review

Build the reviewer with the reviewer feature and the private checker with document. Use lifecycle_registry with --only reviewer --document. Give both signed manifests fs:plan and grant the reviewer invoke:checker. Mount a dedicated, read-only plan directory at /plan on the checker route only. Keep the execution store enabled. The checker reads at most 65537 bytes from plan.json and requires byte equality with the invocation, bounded at 65536 bytes. A deterministic refusal returns an internal error receipt so the journal can close the read. The reviewer maps that receipt to denied or conflict without a finding.

The isolation-probe and probe-reviewer features are disposable conformance fixtures only. They exercise a generated loopback port and two synthetic files. Never deploy these fixtures as the document reviewer.

## Resume regression

Use the combined review fixture on Apple Silicon with the pinned Fastgentic 0.5.4 host. From the integration checkout run the following with REVIEW pointing to the extracted fixture.

```sh
WORK=$(bash "$REVIEW/build.sh" | tail -1)
node engine/extensions/replay-combined.mjs "$LIB/fastgentic-host" "$WORK" "$REVIEW"
```

The negative case changes plan.json after observing the checked checkpoint. A conflict must terminate the review without a recommendation. The other cases require a matching finding, cancellation of a waiting operation and denial without a document grant. Each concurrent invocation owns a separate writable store.
