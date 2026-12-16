# Roadmap

| Milestone | Depends on | Exit condition |
| --- | --- | --- |
| Foundation | Initial repository | Local commit, pinned v1 contract and fixtures, separate branches and worktrees |
| A. Interactive prototype | Foundation | Track A passes its build, contract checks and browser walkthrough |
| B. Rust engine | Foundation | Track B passes its format, lint, unit and CLI contract checks |
| Integration | A and B independently accepted | Coordinator merges both branches and adds a local transport as specified in the integration guide |
| Integrated review | Integration | Same UI walkthrough produces the same snapshots through the Rust-backed adapter |

A and B can start together. Each has all the inputs needed to reach its acceptance gate at the foundation commit.
