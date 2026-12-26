FROM node:24-bookworm-slim AS node
FROM rust:1.96-slim-bookworm
COPY --from=node /usr/local/bin/node /usr/local/bin/
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev git openssh-client sqlite3 coreutils tar gzip chromium fonts-liberation \
    && rm -rf /var/lib/apt/lists/* \
    && rustup component add rustfmt clippy
ENV CARGO_HOME=/opt/dependencies/cargo
ENV npm_config_cache=/tmp/npm-cache
COPY engine/Cargo.toml engine/Cargo.lock /opt/dependencies/engine/
COPY apps/prototype/package.json apps/prototype/package-lock.json /opt/dependencies/frontend/
RUN mkdir -p /opt/dependencies/engine/src \
    && touch /opt/dependencies/engine/src/main.rs \
    && cargo fetch --locked --target "$(rustc -vV | sed -n 's/^host: //p')" --manifest-path /opt/dependencies/engine/Cargo.toml \
    && cd /opt/dependencies/frontend \
    && npm ci --ignore-scripts --no-audit --no-fund \
    && rm -rf /tmp/npm-cache /opt/dependencies/cargo/registry/src \
    && chmod -R a+rX /opt/dependencies

# ssh-keygen resolves the unprivileged UID selected by the verifier.
RUN groupadd --gid 1000 verifier && useradd --uid 1000 --gid 1000 --no-create-home --home-dir /work/home --shell /usr/sbin/nologin verifier
