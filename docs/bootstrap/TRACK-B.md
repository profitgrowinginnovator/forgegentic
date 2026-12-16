# Track B · Minimal Rust orchestration engine

Use branch `track-b/engine`. Write only under `engine/`. Read the [v1 contract](../../contracts/v1/README.md), [golden cases](../../contracts/v1/cases.json), and [Track B acceptance](ACCEPTANCE.md#track-b). Track A is independent and its tooling is unnecessary.

Use the existing Rust 2024 crate and retain the executable name `forgegentic`. Add the library target to the same crate. Use stable Rust, record the version verified, and commit the crate's Cargo.lock.

- Expose a pure library evaluator for structured requests. Keep parsing and process I/O at the wire boundary. Use an input representation that preserves enough type information to follow the contract's validation phases.
- Replace the starter main with the one-shot CLI from the contract. Reject malformed input and duplicate JSON members as specified. Keep stdout machine-readable on both success and failure.
- Simulate tasks and evaluate approval gates deterministically. Cover graph validation, forward references, stable tie-breaking, decision eligibility, and blocked descendants. Test library behavior and exercise the executable itself with all shared golden cases and malformed input.
- Document the library entry point and exact local CLI commands in the track's README.

Run the acceptance checks and commit the owned changes locally. Report the commands and results.
