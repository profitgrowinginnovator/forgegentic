#!/bin/sh
set -eu
export HOME=/work/home npm_config_cache=/work/npm CARGO_HOME=/work/cargo CARGO_TARGET_DIR=/work/target
export CARGO_PROFILE_DEV_DEBUG=0 CARGO_BUILD_JOBS=2 CARGO_NET_OFFLINE=true npm_config_offline=true
export RUSTUP_HOME=/usr/local/rustup PATH="/usr/local/cargo/bin:$PATH"
if [ ! -f /work/.forgegentic-dependencies-ready ]; then
    mkdir -p "$CARGO_HOME" /work/build
    cp -R /opt/dependencies/cargo/. "$CARGO_HOME/"
    cp -R apps contracts design engine /work/build/
    chmod -R u+rwX /work/build "$CARGO_HOME"
    cp -R /opt/dependencies/frontend/node_modules /work/build/apps/prototype/
    touch /work/.forgegentic-dependencies-ready
fi
cd /work/build
