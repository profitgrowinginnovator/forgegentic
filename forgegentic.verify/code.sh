#!/bin/sh
. ./forgegentic.verify/environment.sh

cargo fmt --manifest-path engine/Cargo.toml --all -- --check
cargo clippy --manifest-path engine/Cargo.toml --all-targets --locked --offline -- -D warnings
cargo test --manifest-path engine/Cargo.toml --lib --bin forgegentic --locked --offline
node --check apps/prototype/studio-files.mjs
apps/prototype/node_modules/.bin/tsc --noEmit -p apps/prototype
node --check apps/prototype/studio-archive.mjs
node --check apps/prototype/studio-source-check.mjs
node --check apps/prototype/studio-answers.mjs
npm --prefix apps/prototype test -- studio-lifecycle.test.mjs studio-readiness.test.mjs discovery-form.test.tsx
node --check apps/prototype/installed-studio.mjs
node --check apps/prototype/studio-local-upgrade.mjs
npm --prefix apps/prototype test -- studio-updates.test.mjs StudioUpdates.test.tsx --reporter=verbose
