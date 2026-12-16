# Launch independent Codex sessions in VS Code

The coordinator creates the worktrees under the primary repository's ignored `.worktrees/` directory. Open each worktree directly in a separate VS Code window:

```sh
cd /Users/maarten/Documents/GitHub/forgegentic
git worktree list
code --new-window "$PWD/.worktrees/track-a"
code --new-window "$PWD/.worktrees/track-b"
```

If the `code` command is unavailable, use **File → New Window** and **File → Open Folder** in VS Code for each path, or run `open -na "Visual Studio Code" --args --new-window "$PWD/.worktrees/track-a"` and repeat with `track-b`.

Open the Codex extension in each window, sign in if prompted, and start a new local Codex conversation in each. Paste the corresponding prompt below.

## Track A window

> Verify that your workspace is the track-a worktree on branch track-a/prototype. Read AGENTS.md and docs/bootstrap/TRACK-A.md, then implement Track A and run its section of docs/bootstrap/ACCEPTANCE.md. Write only under apps/prototype/. Read the shared v1 contract and golden cases in place. Commit your changes locally on this branch and report the checks and commit. Leave integration to the coordinator.

## Track B window

> Verify that your workspace is the track-b worktree on branch track-b/engine. Read AGENTS.md and docs/bootstrap/TRACK-B.md, then implement Track B and run its section of docs/bootstrap/ACCEPTANCE.md. Write only under engine/. Read the shared v1 contract and golden cases in place. Commit your changes locally on this branch and report the checks and commit. Leave integration to the coordinator.
