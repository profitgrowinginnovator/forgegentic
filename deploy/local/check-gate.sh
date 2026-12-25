#!/bin/bash
# Run only with the local development checkout and completed SDLC journal.
set -euo pipefail
bin=${1:?installed binary}
source_run=$(cd "${2:?completed run}" && pwd)
copy=$(mktemp -d)
attempt=$(sqlite3 -readonly "$source_run/run.sqlite" "select max(number) from attempts where position=0 and outcome='passed'")
[[ "$attempt" =~ ^[1-9][0-9]*$ ]] || { echo "No passed attempt" >&2; exit 1; }
dir=task-0-attempt-$attempt
mkdir "$copy/$dir"
sqlite3 -readonly "$source_run/run.sqlite" ".backup '$copy/run.sqlite'"
cp -R "$source_run/mission" "$source_run/plan-review" "$copy/"
cp "$source_run/$dir"/{candidate.json,solution.json,acceptance.stdout,acceptance.stderr} "$copy/$dir/"
ln -s "$source_run/$dir/tree" "$copy/$dir/tree"
status(){
 "$bin" integration-status-summary "$copy" | jq -ce --arg stage "$1" '.tasks[0]|{stage:$stage,status,attempt,eligible:(.key|type=="string"),reason:.integration_error,phase:.mission.phase,commit:.candidate.snapshot.commit}'
}
before=$(status intact)
echo "$before"
jq -e '.eligible and .phase=="completed" and .attempt>0' <<<"$before" >/dev/null
mv "$copy/$dir/solution.json" "$copy/report.saved"
missing=$(status removed)
echo "$missing"
jq -e '(.eligible|not) and (.reason|length>0)' <<<"$missing" >/dev/null
mv "$copy/report.saved" "$copy/$dir/solution.json"
sqlite3 "$copy/run.sqlite" "UPDATE run SET definition=json_set(definition,'$.plan.tasks[0].acceptance[0]','/nonexistent/forgegentic-missing-verifier');"
lost=$(status missing-verifier)
echo "$lost"
jq -e '(.eligible|not) and (.reason|length>0)' <<<"$lost" >/dev/null
sqlite3 -readonly "$source_run/run.sqlite" ".backup '$copy/run.sqlite'"
after=$(status restored)
echo "$after"
test "$before" = "$(jq -c '.stage="intact"' <<<"$after")"
