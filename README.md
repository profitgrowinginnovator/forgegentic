# Forgegentic

[forgegentic.com](https://forgegentic.com)

Forgegentic is a local tool for previewing a workflow, inspecting its dependencies, and deciding whether work can pass a human approval gate. The first milestone makes execution order and blocked work visible using simulated tasks.

Start with the [product vision](docs/VISION.md), [architecture](docs/ARCHITECTURE.md), and [roadmap](docs/ROADMAP.md). The [session launch guide](docs/bootstrap/SESSIONS.md) opens the independent Track A and Track B worktrees. The [acceptance checklist](docs/bootstrap/ACCEPTANCE.md) defines how to verify each delivery.

The [v0.1 bootstrap runbook](docs/bootstrap/B-01.md) covers release installation, independent verification, recovery, and the gated self-development pilot. The [self-development roadmap](docs/bootstrap/SELF-DEVELOPMENT.md) maps the approved prototype to reviewable PRs.

## Run Forgegentic

```sh
./forgegentic dev
```

The launcher builds and runs the Rust CLI. Development requires Node.js 24, npm, Rust/Cargo, Git, sqlite3 and an authenticated Codex CLI. Open the loopback URL printed by Vite to work in Forgegentic Studio. The current Forgegentic checkout is the default workspace. To work with another local Git checkout, start Studio with:

```sh
./forgegentic dev --workspace /path/to/local/repository --port 5173
```

Studio reads the selected checkout directly from the local file system. Dependencies stay in the app checkout, and workspace state lives under the checkout-specific directory printed at startup. Override the state parent with `FORGEGENTIC_HOME`. Set `FORGEGENTIC_STUDIO_DOCKER=1` to enable local Docker environment actions.

To deploy a pushed GitHub branch to Cloud Run:

```sh
./forgegentic deploy --target gcp --github OWNER/REPO --ref refs/heads/main --config gcp-config.json
```

See the [Cloud Run runbook](deploy/gcp/README.md) for credentials, scaling, and `undeploy`.
