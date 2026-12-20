#!/bin/sh
# Sourced by each check from the extracted candidate root.
set -eu
export CARGO_PROFILE_DEV_DEBUG=0
export CARGO_BUILD_JOBS=2

if [ ! -f /work/.forgegentic-dependencies-ready ]; then
    mkdir -p "$CARGO_HOME" apps/prototype/node_modules
    cp -R /opt/dependencies/cargo/. "$CARGO_HOME/"
    cp -R /opt/dependencies/frontend/node_modules/. apps/prototype/node_modules/
    touch /work/.forgegentic-dependencies-ready
fi
