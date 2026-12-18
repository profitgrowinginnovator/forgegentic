# Specification artifact and relationship contract

## Canonical representation
Markdown is canonical. Each managed artifact begins with a --- delimiter, a strict JSON object (valid YAML 1.2 subset), closing --- line and human-readable Markdown. Starting with JSON avoids new YAML dependencies and ambiguity. Stable IDs survive file renames; revision increases on semantic change; SHA-256 hashes exact UTF-8 bytes. Status starts proposed. A reviewed revision or decision changes approval/retirement, not filename or agent claim. Do not confuse body or status with verification.

Required metadata: schema_version, id, type, title, revision, status. See artifact-contract.schema.json. Reject duplicate object keys, globally duplicate IDs, unknown fields, unsupported versions, unsafe paths, oversized inputs and symlinks escaping root. Invalid edits never overwrite last valid graph; errors identify artifact/file.

## Directed relationships
| Edge | Source → target |
|---|---|
| parent | Epic → vision; story → epic; component → vision |
| depends_on | Story → prerequisite story; work package → prerequisite work package |
| components | Story/test/work package → component |
| verifies | Test case → story |
| addresses | ADR → story |
| implements | Work package → story |
| role | Work package → agent role |

Derive inverse edges automatically; do not duplicate on both ends. Test criteria must belong to a verified story's acceptance_ids. Every mandatory criterion has at least one test spec; multiple tests allowed. Validate edge types, existence, duplicate references, self-dependency, dependency cycles, parent acyclicity. Stable ordering by ID/type. Metadata does not authorize execution. Work package dependencies govern scheduling; story prerequisites govern final acceptance; early scoped component work can occur before full story dependencies but not count as full story acceptance.

## Change impact
Compare exact old/new content digests and IDs, then enumerate direct changes, affected artifacts and reason paths. Follow inverse prerequisite edges to dependent stories/work packages; follow story to tests, components and mapped code; tests/ADRs/components back to linked stories for review. Parent change suggests review of children, not automatic changes to every file. Distinguish required revalidation (changed criterion, mapped code/test/dependency) from suggested review (design/ADR ripple) and unaffected. Deduplicate and sort. Planner proposes scope; deterministic validator checks approved mandate, roles and prerequisites. Do not widen authorization silently.

## Trace code and tests
Versioned mapping record: spec_id, criterion_ids, spec_revision, spec_sha256, commit, path, optional symbol, test_case_ids, executable selector, mapping_status (proposed/verified/stale), verifier_run_id and evidence IDs. Validate actual paths and Git tree. A mapping or source marker is not proof; independent verdict with exact tested inputs is required. If criterion/test/profile/mapped code changes, invalidate affected evidence and rerun; conservatively run agreed full regression on integrated commit in pilot. Record manual gates only when explicitly permitted, as genuine human evidence.

## Proposed interface
- forgegentic spec validate <root>
- forgegentic spec graph <root>
- forgegentic spec impact <root> <id>
- forgegentic spec coverage <root> --commit <sha>

Agree exact commands in WP-001; current CLI might differ. JSON machine output and human readable summary; invalid graph nonzero. SQLite or Postgres can index and serve events, but is not a second editable requirements source. Graph-index can be deleted/rebuilt; check deterministic graph hash. Execution/evidence state retained separately.

## Version and authority
Agent output is proposal. Freeze approved spec and acceptance/test profile hashes, verifier identity and policy for active runs. Material spec or protected test/authority changes require revised approval and impact/replan, not developer edits. Protect prior evidence, stable binaries and trusted verifier from workers.
