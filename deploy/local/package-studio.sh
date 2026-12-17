#!/bin/sh
set -eu

if [ "$#" -ne 1 ]; then
  echo 'Usage: sh deploy/local/package-studio.sh /path/to/forgegentic.tar.gz' >&2
  exit 2
fi
case "$1" in
  /*) archive=$1 ;;
  *) archive=$PWD/$1 ;;
esac
root=$(CDPATH= cd -- "$(dirname "$0")/../.." && pwd)
app=$root/apps/prototype
package=$(mktemp -d)
trap 'rm -rf "$package"' EXIT HUP INT TERM

cargo build --locked --release --manifest-path "$root/engine/Cargo.toml" --target-dir "$package/build"
mkdir "$package/frontend"
cp -R "$app/src" "$app/public" "$package/frontend/"
cp "$app/package.json" "$app/package-lock.json" "$app/tsconfig.json" "$app/index.html" "$app/"*.mjs "$package/frontend/"
(cd "$package/frontend" && npm ci && npm run build)
mkdir -p "$package/archive/forgegentic-studio"
runtime=$package/archive/forgegentic-studio
cp "$package/build/release/forgegentic" "$package/archive/"
cp -R "$package/frontend/dist" "$runtime/"
for file in installed-studio managed-workspaces product-store studio-bridge studio-lifecycle studio-releases studio-discovery studio-verify studio-verifiers studio-docker github-store postgres-store; do
  cp "$app/$file.mjs" "$runtime/"
done
# Ship the local GitHub workflow modules alongside the bridge.
for file in "$app"/studio-github*.mjs "$app"/studio-publish*.mjs "$app"/studio-managed*.mjs "$app"/studio-candidate*.mjs; do
  if [ -f "$file" ]; then cp "$file" "$runtime/"; fi
done
"$package/archive/forgegentic" --version | cut -d ' ' -f 2 > "$runtime/version.txt"
tar -C "$package/archive" -czf "$archive" forgegentic forgegentic-studio
printf 'Studio archive: %s\n' "$archive"
