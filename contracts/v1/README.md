# Forgegentic v1 wire contract

## Request

A UTF-8 JSON object with exactly three fields:

- `version` is the JSON number 1 (including equivalent numeric spellings such as 1.0).
- `workflow` is an object containing only `steps`, a nonempty array. Each step contains exactly `id`, `kind`, and `dependsOn`. An ID is a nonempty ASCII string matching `^[A-Za-z0-9_-]+$`. IDs are unique. Kind is `task` or `approval`. Dependencies are an array of unique step IDs that exist in the workflow. Graphs must be acyclic, including self-edges. Forward references are valid.
- `decisions` is an object mapping approval step IDs to `approve` or `reject`. It may be empty. A decision may only be supplied for a gate whose prerequisites succeed during evaluation. JSON object member names must be unique.

## Evaluation

1. Validate JSON syntax, then object shape, version, kinds and scalar types outside individual decision entries. Validate graph constraints next, then decision keys and values. A syntactically valid request with invalid object shape or scalar types yields `INVALID_REQUEST`. Invalid ID grammar, duplicate IDs, unknown or duplicate dependencies, and cycles yield `INVALID_WORKFLOW`. Unknown decision keys, decisions for task steps and invalid decision values yield `INVALID_DECISION`. Duplicate object members are invalid requests.
2. Initialize all states to `pending`. Visit the graph in topological order, selecting the earliest step in request order among currently unvisited steps whose dependencies have all been visited. Apply these rules once per step:
   - Any `rejected` or `blocked` dependency makes the step `blocked`.
   - Otherwise any dependency other than `succeeded` leaves the step `pending`.
   - Otherwise a task succeeds immediately.
   - Otherwise an approval with no decision becomes `awaiting_approval`. A decision of `approve` makes it `succeeded`. A decision of `reject` makes it `rejected`.
3. If any supplied decision was not applied, yield `INVALID_DECISION` and discard the snapshot.
4. Emit one event for each transition out of `pending`, in visit order. Use 1-based consecutive `seq` values. Return steps in request order.
5. Overall status is `waiting` if any step awaits approval. Otherwise it is `rejected` if any step is rejected. Otherwise it is `completed`.

## Response

Successful evaluation, including rejection by a human, returns exactly this structure:

```json
{"version":1,"status":"waiting","steps":[{"id":"gate","state":"awaiting_approval"}],"events":[{"seq":1,"stepId":"gate","state":"awaiting_approval"}]}
```

Errors return exactly `{"version":1,"error":{"code":"INVALID_REQUEST"}}` with the applicable code. Invalid JSON syntax or invalid UTF-8 yields `INVALID_JSON`. JSON field order and insignificant whitespace have no meaning. Events have no timestamps. The complete response must be deterministic for identical input.

## CLI transport

The Rust executable reads one request from stdin to EOF and writes one JSON response with a trailing newline to stdout. It exits 0 for evaluation results and 2 for protocol errors. Diagnostics, if any, go to stderr. A second JSON value in stdin is invalid JSON.

[Golden cases](cases.json) contain a name, request, response and expected CLI exit code for each case. Each track should consume these cases directly in its tests.
