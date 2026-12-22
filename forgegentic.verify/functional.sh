#!/bin/sh
. ./forgegentic.verify/environment.sh

cargo test --manifest-path engine/Cargo.toml --test wire --locked --offline
cargo test --manifest-path engine/Cargo.toml --test orchestration --locked --offline
npm --prefix apps/prototype run build
npm --prefix apps/prototype test
# Exercise both archive workflows without any system archiver on PATH.
cd apps/prototype
node_bin=$(command -v node)
PATH=/nonexistent "$node_bin" node_modules/vitest/vitest.mjs run studio-files.test.mjs
