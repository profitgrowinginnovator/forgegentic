#!/bin/sh
set -eu

if [ "$#" -ne 3 ]; then
  echo 'usage: sh deploy/local/build-ui.sh <repository> <reviewed source ref> <local image tag>' >&2
  exit 2
fi
repo=$(git -C "$1" rev-parse --show-toplevel)
revision=$(git -C "$repo" rev-parse --verify "$2^{commit}")
recipe=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ -n "${FORGEGENTIC_IMAGE_ARCH:-}" ]; then arch=$FORGEGENTIC_IMAGE_ARCH
else
case "$(docker info --format '{{.Architecture}}')" in
  aarch64|arm64) arch=arm64 ;;
  x86_64|amd64) arch=amd64 ;;
  *) echo 'Unsupported Docker architecture' >&2; exit 2 ;;
esac
fi
case "$arch" in amd64|arm64) ;; *) echo "Unsupported target architecture" >&2; exit 2;; esac
base=${FORGEGENTIC_IMAGE_BASE:-scratch}
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/source" "$scratch/image"
git -C "$repo" archive --format=tar --output="$scratch/source.tar" "$revision"
tar -xf "$scratch/source.tar" -C "$scratch/source"
(
  cd "$scratch/source/apps/prototype"
  npm ci --ignore-scripts
  npm run build
  mv dist "$scratch/image/site"
)
CGO_ENABLED=0 GOOS=linux GOARCH="$arch" go build -trimpath -o "$scratch/image/serve" "$recipe/serve.go"
cat > "$scratch/image/Dockerfile" <<DOCKER
FROM $base
COPY serve /serve
COPY site /site
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/serve"]
DOCKER
docker build --platform "linux/$arch" --network none --label "org.opencontainers.image.revision=$revision" --tag "$3" "$scratch/image"
printf 'Git revision %s\nContainer port 8080\nHealth path /healthz\n' "$revision"
