#!/bin/sh
set -eu
umask 077

if [ "$#" -ne 3 ]; then
  echo "usage: $0 <repository> <installed-release-directory> <new-run-directory>" >&2
  exit 2
fi
repo=$(git -C "$1" rev-parse --show-toplevel)
release=$(cd "$2" && pwd -P)
run_parent=$(cd "$(dirname "$3")" && pwd -P)
run="$run_parent/$(basename "$3")"
case "$run" in "$repo"|"$repo"/*|"$release"|"$release"/*)
  echo "Use a run directory outside the source and release" >&2; exit 2;;
esac
test "$(codex --version)" = 'codex-cli 0.178.0'
(cd "$release" && shasum -a 256 -c SHA256SUMS)
baseline=$(sed -n 's/^source_commit=//p' "$release/RELEASE")
test "$(git -C "$repo" rev-parse HEAD)" = "$baseline"
test -z "$(git -C "$repo" status --porcelain)"
mkdir "$run"
set -- "$release/controls/prepare.py" --baseline "$baseline" --approved pilot-launch \
  --task pilot-sql --task pilot-wire --task pilot-browser --output "$run/plan.json"
if [ -n "${FORGEGENTIC_CODEX_MODEL:-}" ]; then
  set -- "$@" --model "$FORGEGENTIC_CODEX_MODEL"
fi
python3 "$@"
exec "$release/bin/forgegentic" run "$repo" "$run/plan.json" "$run/state"
