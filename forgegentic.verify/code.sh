#!/bin/sh
. ./forgegentic.verify/environment.sh

cargo fmt --manifest-path engine/Cargo.toml --all -- --check
cargo clippy --manifest-path engine/Cargo.toml --all-targets --locked --offline -- -D warnings
cargo test --manifest-path engine/Cargo.toml --lib --bin forgegentic --locked --offline
