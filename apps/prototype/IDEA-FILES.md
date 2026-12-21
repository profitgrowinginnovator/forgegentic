# Local Studio idea files

The operator approved prototype 9619b5ec-f592-4f35-9363-24e1c0913edc revision 1 on 2026-12-21.

As an idea author I can add multiple source files, review names, remove individual selections and submit with or without files. I can correct a rejected selection without rewriting the brief.

Original bytes stay under the local Studio state directory in `idea-files` for later discovery runs. Workspace history can include names and derived findings. Studio does not automatically publish originals or supply them to build and deployment. Discovery can send file contents to the model. Use the original Studio machine for refinement. Text and code can appear directly in local discovery plans. Large inputs use a numbered file manifest. PDF, Word, Excel and image interpretation depends on readers available to the discovery worker. Files are untrusted data and cannot grant permission to act.

There is no default product quota. Optional positive `FORGEGENTIC_FILE_BYTES` sets the per-file byte limit. Browser and server memory constrain JSON uploads.

## Acceptance evidence

Run these scripts from the frozen checkout with the dependency image and writable /work and /tmp.

- `sh forgegentic.verify/code.sh` checks Rust formatting, Clippy, unit tests, JavaScript syntax and TypeScript.
- `sh forgegentic.verify/functional.sh` runs engine integration tests, the frontend build and Vitest. The Studio workflow submits three selections with a 16-byte test limit, checks the rejected name and preserved fields, removes one, reloads exactly two names and checks two unique markers in the discovery plan. A separate file-free idea starts discovery with neither marker. The test substitutes /bin/true for the scheduler after plan creation.
- `sh forgegentic.verify/security.sh` checks publication gates, traversal, malformed encoding, private file modes, binary fidelity and repository isolation.
- `sh forgegentic.verify/performance.sh` requires 50 CLI evaluations within 10 seconds and 50 two-file saves with exact discovery reads within 5 seconds.

Native follow-up requires installed Studio and an authenticated discovery worker. Attach a PDF, Word document, spreadsheet and image containing different labels. Check that discovery reports each label without executing any embedded instructions. Linux offline checks do not validate native pickers or model interpretation.
