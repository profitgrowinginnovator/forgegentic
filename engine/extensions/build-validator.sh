#!/bin/sh
# Assemble the WASI P3 guest offline with the operator's qualified toolchain.
set -eu
umask 077
engine=$(cd "$(dirname "$0")/.." && pwd)
case "$1" in /*) fg=$1;; *) fg=$PWD/$1;; esac
lib=$(cd "$2" && pwd)
fixtures=$(cd "$3" && pwd)
mkdir "$4"
out=$(cd "$4" && pwd)
lock=$engine/sdlc/runtime-lock.json
node - "$lock" "$fg" "$lib/fastgentic-host" <<'JS'
const fs=require('node:fs'),crypto=require('node:crypto')
const [lock,fg,host]=process.argv.slice(2)
const pins=JSON.parse(fs.readFileSync(lock)).sha256
for(const [file,key] of [[fg,'fastgentic-aarch64-apple-darwin'],[host,'fastgentic-host']]){
  if(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')!==pins[key]) throw Error('Runtime pin mismatch '+key)
}
JS
mkdir "$out/combined"
cp "$fixtures/combined/review-deployment.json" "$fixtures/combined/infrastructure.wasm" "$out/combined/"
target="$engine/extensions/target"
cargo +nightly-2026-12-05 build --manifest-path "$engine/extensions/Cargo.toml" --target-dir "$target" --offline --locked --target wasm32-wasip3 --features validator
"${FORGEGENTIC_WASM_TOOLS:?select wasm-tools 1.264.0}" strip "$target/wasm32-wasip3/debug/forgegentic-lifecycle.wasm" -o "$out/validator.wasm"
"$fg" init "$out/validator"
cargo run --manifest-path "$engine/Cargo.toml" --offline --locked --example lifecycle_registry -- "$out/validator" "$lib/registry" "$out" --only validator
cd "$out/validator"
"$fg" --json build application.json -o application.wasm >build.json
"$fg" --json inspect application.wasm >inspect.json
node "$engine/extensions/validator-probes.mjs" >probes.json
