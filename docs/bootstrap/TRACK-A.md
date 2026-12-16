# Track A · Interactive product prototype

Use branch `track-a/prototype`. Write only under `apps/prototype/`. Read the [v1 contract](../../contracts/v1/README.md), [golden cases](../../contracts/v1/cases.json), and [Track A acceptance](ACCEPTANCE.md#track-a). Track B is independent and its executable is unnecessary.

Create a Vite + TypeScript browser app. Put its package manifest, npm lockfile, tests, and development instructions in the owned directory. Provide `dev`, `build`, and non-watch `test` scripts. Use a supported Node.js LTS version and document the version verified.

- Initialize from the workflow in the shared `waiting` case. Display every step in source order with its kind, prerequisites and current state, plus the run status and ordered events.
- Offer Approve and Reject for each awaiting gate. Submit the workflow and accumulated decisions, then render the new snapshot. Reset clears every decision and evaluates the initial request again.
- Provide a workflow JSON editor accepting the contract's `workflow` object. Applying a workflow evaluates it with empty decisions and replaces the active workflow only on success. Keep the previous valid snapshot on failures, and display the applicable error.
- Implement an asynchronous adapter `evaluate(request): Promise<EvaluationResponse>` with contract-shaped parsed JSON on both sides. Use a local simulator as the default adapter. Detect invalid raw editor JSON, including duplicate member names, before passing parsed input to the adapter. Keep evaluation logic out of components. Keep UI actions consistent while a response is pending and show transport failures separately from protocol errors.
- Test the simulator against each shared golden case and cover the UI behavior described in acceptance. Provide a runnable browser walkthrough in the track's README.

Run the acceptance checks and commit the owned changes locally. Report the commands and results.
