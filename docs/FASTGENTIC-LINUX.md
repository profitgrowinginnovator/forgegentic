# Fastgentic 0.5.4 in Studio verification

The host lock in `engine/sdlc/runtime-lock.json` still describes the approved Apple Silicon mission. Its Linux entries cover the verifier distribution only. Studio reads the Docker target before dispatch for Fastgentic requests and includes both sets of Linux hashes for portable dependency images. A workstation release snapshot can be incomplete.

## Distribution checks

On 2026-12-27 the signed [0.5.4 release](https://github.com/profitgrowinginnovator/fastgentic/releases/tag/v0.5.4) resolved to the lock's source commit. Both GNU/Linux assets matched GitHub's SHA-256 metadata and the pinned Minisign key. Both passed the following check on Docker Desktop on Apple Silicon, including emulated amd64, with networking disabled and UID 1000. It checks version, doctor tool hashes, SDK directory presence and flow registry hashes. It does not establish application acceptance or Rig support.

Run from the repository root with Docker and Node 24 installed.

```sh
assets=$(mktemp -d)
gh release download v0.5.4 -R profitgrowinginnovator/fastgentic -p '*linux*' -D "$assets"
node deploy/local/check-fastgentic-linux.mjs "$assets"
```

## Upstream reproduction

Both signed GNU/Linux executables extract a program requiring GLIBC_2.39. On Debian Bookworm (glibc 2.36) the program fails before printing a version. Use Debian Trixie for verification. The Linux arm64 distribution also lacks the bundled rig-adapter present on amd64. Confirm the intended upstream platform coverage before using Rig on arm64.

```sh
for pair in arm64:aarch64 amd64:x86_64; do
  for base in bookworm trixie; do
    docker run --rm --platform "linux/${pair%:*}" --network none \
      -v "$assets/fastgentic-${pair#*:}-unknown-linux-gnu:/asset:ro" \
      "debian:$base-slim" sh -ec '
        cp /asset /tmp/fg
        chmod +x /tmp/fg
        /tmp/fg --version
        /tmp/fg doctor --json
        find /root/.cache/fastgentic -name rig-adapter'
  done
done
```
