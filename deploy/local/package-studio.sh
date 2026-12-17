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

mkdir "$package/frontend"
cp -R "$app/src" "$app/public" "$package/frontend/"
cp "$app/package.json" "$app/package-lock.json" "$app/tsconfig.json" "$app/index.html" "$app/"*.mjs "$package/frontend/"
(cd "$package/frontend" && npm ci && npm run build)
mkdir -p "$package/archive/forgegentic-studio"
runtime=$package/archive/forgegentic-studio
cp -R "$package/frontend/dist" "$runtime/"
for file in installed-studio managed-workspaces product-store studio-bridge studio-lifecycle studio-releases studio-discovery studio-verify studio-verifiers studio-docker github-store postgres-store; do
  cp "$app/$file.mjs" "$runtime/"
done
# Ship the local GitHub workflow modules alongside the bridge.
for file in "$app"/studio-github*.mjs "$app"/studio-publish*.mjs "$app"/studio-managed*.mjs "$app"/studio-candidate*.mjs; do
  if [ -f "$file" ]; then cp "$file" "$runtime/"; fi
done
sed -n 's/^version = "\(.*\)"$/\1/p' "$root/engine/Cargo.toml" > "$runtime/version.txt"
tar -C "$runtime" -czf "$package/studio.tar.gz" .
bundle=$package/studio.tar.gz
build=${CARGO_TARGET_DIR:-"$package/build"}
bin=forgegentic
case "$(uname -s)" in
  MSYS*|MINGW*|CYGWIN*)
    bundle=$(cygpath -am "$bundle")
    bin=forgegentic.exe
    ;;
esac
FORGEGENTIC_BUNDLE_RUNTIME="$bundle" \
  cargo build --locked --release --manifest-path "$root/engine/Cargo.toml" --target-dir "$build"
cp "$build/release/$bin" "$package/archive/"
tar -C "$package/archive" -czf "$archive" "$bin"
printf 'Studio archive: %s\n' "$archive"
