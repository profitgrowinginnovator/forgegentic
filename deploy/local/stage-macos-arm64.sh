#!/bin/bash
# Run only on a trusted Apple Silicon host, from a reviewed checkout.
set -euo pipefail
if [[ $# != 2 || ! $1 =~ ^[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+$ || ! $2 =~ ^([a-f0-9]{40}|[a-f0-9]{64})$ ]]; then
  echo "Usage: $0 OWNER/REPO FULL_REVIEWED_COMMIT" >&2
  exit 2
fi
repo=$1
rev=$2
[[ $(uname -s) == Darwin && $(uname -m) == arm64 ]] || { echo 'Use an Apple Silicon Mac.' >&2; exit 1; }
[[ $(git rev-parse --verify "$rev^{commit}") == "$rev" ]]
# Permit staging a reviewed local commit before its main and tag pushes.
remote=$(git remote get-url origin)
case "${remote%.git}" in
  "https://github.com/$repo"|"git@github.com:$repo") ;;
  *) echo "Repository does not match origin." >&2; exit 1 ;;
esac
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
git archive "$rev" | tar -x -C "$temp"
cd "$temp"
version=$(sed -n 's/^version = "\(.*\)"$/\1/p' engine/Cargo.toml)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
archive="forgegentic-v$version-aarch64-apple-darwin.tar.gz"
(
  unset GH_TOKEN GITHUB_TOKEN SSH_AUTH_SOCK FORGEGENTIC_STUDIO_RUNTIME
  export CARGO_TARGET_DIR="$temp/target"
  sh deploy/local/package-studio.sh "$archive"
  node deploy/local/smoke-binstall.mjs "$archive"
)
tar -xzf "$archive" -O forgegentic > "$temp/check-mac"
file "$temp/check-mac" | grep -E 'Mach-O 64-bit executable arm64'
digest=$(shasum -a 256 "$archive" | cut -d' ' -f1)
# Stage a blob without changing a branch, PR, tag or public release.
blob=$(node -e 'process.stdout.write(JSON.stringify({encoding:"base64",content:require("fs").readFileSync(process.argv[1],"base64")}))' "$archive" |
  gh api --method POST "repos/$repo/git/blobs" --input - --jq .sha)
[[ $blob =~ ^([a-f0-9]{40}|[a-f0-9]{64})$ ]]
gh api "repos/$repo/git/blobs/$blob" -H 'Accept: application/vnd.github.raw+json' > "$temp/check-upload"
cmp "$archive" "$temp/check-upload"
gh variable set FORGEGENTIC_MAC_ARM64 --repo "$repo" --body "$rev:$blob:$digest"
echo "Staged and verified $archive ($digest) for $rev. Retry the failed jobs for that revision."
