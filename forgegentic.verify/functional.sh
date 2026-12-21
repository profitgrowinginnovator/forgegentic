#!/bin/sh
. ./forgegentic.verify/environment.sh

cargo test --manifest-path engine/Cargo.toml --test wire --locked --offline
cargo test --manifest-path engine/Cargo.toml --test orchestration --locked --offline
npm --prefix apps/prototype run build
npm --prefix apps/prototype test
npm --prefix apps/prototype test -- studio-files.test.mjs -t 'submit, correct a rejection'
