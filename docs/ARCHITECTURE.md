# Architecture

| Path | Responsibility |
| --- | --- |
| `apps/prototype/` | Track A browser UI, TypeScript simulator, adapter boundary, package scripts and tests |
| `engine/` | Track B Rust crate, pure evaluation function, one-shot JSON CLI and tests |
| `contracts/v1/` | Coordinator-owned wire contract and shared golden cases |
| `docs/` | Coordinator-owned product, governance and delivery instructions |

Both implementations evaluate the same request independently. The workflow and accumulated decisions represent all run input. A response is a complete snapshot with ordered events, so rendering and retrying require no retained engine session. The prototype uses a local adapter first and can connect through a loopback HTTP bridge. The engine exposes its evaluator as a library and its wire boundary as a CLI reading stdin and writing stdout. Its separate `run` command schedules trusted native plans with sandboxed Codex workers. The preview bridge invokes only the evaluator.

The CLI protocol is the interoperability boundary. Browser rendering and transport handling live on the application side. Validation, dependency evaluation, and event ordering follow the shared contract on both sides.
