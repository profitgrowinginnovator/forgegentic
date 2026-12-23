#!/bin/sh
. ./forgegentic.verify/environment.sh

# Exercise independent acceptance and both scope and publication boundaries.
for check in     worker_success_cannot_override_independent_acceptance     destination_change_requires_new_approval_and_conflicts_do_not_publish     out_of_scope_and_post_verification_failures_cannot_publish
do
    output=$(cargo test --manifest-path engine/Cargo.toml --test orchestration --locked --offline -- "$check" --exact)
    printf '%s\n' "$output"
    printf '%s\n' "$output" | grep -F "test $check ... ok" >/dev/null
done
npm --prefix apps/prototype test -- studio-files.test.mjs -t 'local file permissions and invalid inputs'
npm --prefix apps/prototype test -- studio-files.test.mjs -t 'ZIP safety and approved revision history'
npm --prefix apps/prototype test -- studio-backlog.test.mjs -t 'discovery submission survives|discovery accepts legacy'
npm --prefix apps/prototype test -- studio-readiness.test.mjs -t 'defensive draft'
npm --prefix apps/prototype test -- studio-updates.test.mjs -t 'security' --reporter=verbose
