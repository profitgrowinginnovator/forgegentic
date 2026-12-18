---
{
  "schema_version": 1,
  "id": "COMP-009",
  "type": "component",
  "title": "Release and incident provider",
  "revision": 1,
  "status": "proposed",
  "parent": "VIS-001"
}
---

# Release and incident provider

## Responsibility
Build exact committed source, store artifact digest, test deployment, health event, incident dedup and rollback.

## Source mapping candidates
apps/prototype/studio-releases.mjs; apps/prototype/studio-docker.mjs; deploy/local/** (existing)

The proposed paths are not claims that code already exists. A task must bind verified actual files/symbols and a commit to evidence after integration.
