#!/bin/sh
set -eu
umask 077

if [ "$#" -ne 3 ]; then
  echo "usage: $0 <repository> <source-ref> <new-external-release-directory>" >&2
  exit 2
fi
repo=$(git -C "$1" rev-parse --show-toplevel)
commit=$(git -C "$repo" rev-parse --verify "$2^{commit}")
destination_parent=$(cd "$(dirname "$3")" && pwd -P)
destination="$destination_parent/$(basename "$3")"
case "$destination" in "$repo"|"$repo"/*) echo "Install outside the repository" >&2; exit 2;; esac
test ! -e "$destination"
test "$(rustc --version | cut -d ' ' -f 2)" = 1.96.0

staging=$(mktemp -d "$destination_parent/.forgegentic-v0.1.XXXXXX")
trap 'rm -rf "$staging"' EXIT
mkdir "$staging/source" "$staging/release" "$staging/release/bin"
git -C "$repo" archive --format=tar --output="$staging/source.tar" "$commit"
tar -xf "$staging/source.tar" -C "$staging/source"
export CARGO_TARGET_DIR="$staging/target"
cargo build --manifest-path "$staging/source/engine/Cargo.toml" --release --locked
binary=$(sed -n 's/^name = "\([^"]*\)"$/\1/p' "$staging/source/engine/Cargo.toml" | head -n 1)
case "$binary" in forgegentic|forgentic) ;; *) echo 'Unexpected release binary' >&2; exit 2 ;; esac
install -m 555 "$CARGO_TARGET_DIR/release/$binary" "$staging/release/bin/$binary"
cp -R "$staging/source/bootstrap" "$staging/release/controls"
cp "$staging/source/engine/demo.sh" "$staging/source/engine/demo_check.py" "$staging/release/controls/"
{
  version=$(sed -n 's/^version = "\([^"]*\)"$/\1/p' "$staging/source/engine/Cargo.toml" | head -n 1)
  printf 'version=%s\nsource_commit=%s\n' "$version" "$commit"
  rustc --version
  cargo --version
  printf 'verified_codex=codex-cli 0.178.0\n'
  uname -sm
} > "$staging/release/RELEASE"
(
  cd "$staging/release"
  shasum -a 256 RELEASE "bin/$binary" controls/* > SHA256SUMS
)
mv "$staging/release" "$destination"
