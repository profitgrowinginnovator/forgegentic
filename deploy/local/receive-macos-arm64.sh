#!/bin/bash
set -euo pipefail
oid='([a-f0-9]{40}|[a-f0-9]{64})'
[[ ${MAC_INPUT:-} =~ ^$oid:$oid:[a-f0-9]{64}$ ]] || { echo 'Invalid Mac build metadata.' >&2; exit 1; }
IFS=: read -r rev blob digest <<< "$MAC_INPUT"
[[ $rev == "$GITHUB_SHA" && $(git rev-parse HEAD) == "$rev" ]] || { echo "Wrong source revision." >&2; exit 1; }
version=$(sed -n 's/^version = "\(.*\)"$/\1/p' engine/Cargo.toml)
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
if [[ $GITHUB_REF_TYPE == tag ]]; then [[ $GITHUB_REF_NAME == "v$version" ]]; fi
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
gh api "repos/$GITHUB_REPOSITORY/git/blobs/$blob" -H 'Accept: application/vnd.github.raw+json' > "$tmp/archive"
echo "$digest  $tmp/archive" | sha256sum --check -
[[ $(tar -tzf "$tmp/archive") == forgegentic ]]
tar -xOzf "$tmp/archive" forgegentic > "$tmp/binary"
file "$tmp/binary" | grep -E 'Mach-O 64-bit .*arm64'
mkdir -p dist
mv "$tmp/archive" "dist/forgegentic-v$version-aarch64-apple-darwin.tar.gz"
echo "Verified native Mac package for $rev ($digest)."
