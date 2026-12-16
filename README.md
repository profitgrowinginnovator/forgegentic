# Forgegentic

[forgegentic.com](https://forgegentic.com)

Forgegentic is a local tool for previewing a workflow, inspecting its dependencies, and deciding whether work can pass a human approval gate. The first milestone makes execution order and blocked work visible using simulated tasks.

Start with the [product vision](docs/VISION.md), [architecture](docs/ARCHITECTURE.md), and [roadmap](docs/ROADMAP.md). The [session launch guide](docs/bootstrap/SESSIONS.md) opens the independent Track A and Track B worktrees. The [acceptance checklist](docs/bootstrap/ACCEPTANCE.md) defines how to verify each delivery.

The [v0.1 bootstrap runbook](docs/bootstrap/B-01.md) covers release installation, independent verification, recovery, and the gated self-development pilot. The [self-development roadmap](docs/bootstrap/SELF-DEVELOPMENT.md) maps the approved prototype to reviewable PRs.

## Run Forgegentic

```sh
./forgegentic dev
```

Development requires Python 3, Node.js 24, npm, Rust/Cargo, Git, sqlite3 and an authenticated Codex CLI. It builds the scheduler and starts the product studio on loopback. Vite prints the URL. Set `--port` to prefer a particular port. Dependencies stay in the app checkout, and engine builds and workspace state live under the checkout-specific directory printed at startup. Override the state parent with `FORGEGENTIC_HOME`. Set `FORGEGENTIC_STUDIO_DOCKER=1` to enable local Docker environment actions.

For `./forgegentic deploy --target gcp --min 0 --max 10 --config gcp-config.json` and `./forgegentic undeploy`, see the [Cloud Run runbook](deploy/gcp/README.md).
