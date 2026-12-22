FROM node:24-bookworm-slim AS node
FROM rust:1.96-bookworm
COPY --from=node /usr/local/bin/node /usr/local/bin/
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -sf ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && apt-get update && apt-get install -y --no-install-recommends git sqlite3 coreutils tar chromium fonts-liberation \
    && rm -rf /var/lib/apt/lists/* \
    && rustup component add rustfmt clippy
ENV CARGO_HOME=/opt/dependencies/cargo
ENV npm_config_cache=/opt/dependencies/npm
COPY engine/Cargo.toml engine/Cargo.lock /opt/dependencies/engine/
COPY apps/prototype/package.json apps/prototype/package-lock.json /opt/dependencies/frontend/
RUN mkdir -p /opt/dependencies/engine/src \
    && touch /opt/dependencies/engine/src/main.rs \
    && cargo fetch --locked --manifest-path /opt/dependencies/engine/Cargo.toml \
    && cd /opt/dependencies/frontend \
    && npm ci --ignore-scripts --no-audit --no-fund \
    && chmod -R a+rX /opt/dependencies
