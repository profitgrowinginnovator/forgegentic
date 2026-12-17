FROM rust:1.96-bookworm AS engine
WORKDIR /build
COPY engine/ ./
RUN cargo build --locked --release

FROM node:24-bookworm-slim AS studio
WORKDIR /app
COPY apps/prototype/package*.json ./
RUN npm ci --ignore-scripts
COPY apps/prototype/ ./
RUN npm run build

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl postgresql-client \
    && curl --fail --silent --show-error --location \
        https://storage.googleapis.com/alloydb-auth-proxy/v1.19.0/alloydb-auth-proxy.linux.amd64 \
        --output /usr/local/bin/alloydb-auth-proxy \
    && chmod 0755 /usr/local/bin/alloydb-auth-proxy \
    && apt-get purge -y --auto-remove curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=engine /build/target/release/forgegentic /usr/local/bin/forgegentic
COPY --from=studio /app/*.mjs ./
COPY --from=studio /app/dist ./dist
USER node
EXPOSE 8080
ENTRYPOINT ["node", "cloud-studio.mjs"]
