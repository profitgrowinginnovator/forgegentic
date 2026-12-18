# Studio regression acceptance

Freeze the executable checks outside implementation worker write scopes in WP-001. Run them on the Next baseline and the integrated WP-004, WP-008 and promotion candidates. Save the exact revision, oracle digest, configuration, logs and verdict alongside the other independent evidence.

| ID | Required behavior |
| --- | --- |
| SR-01 | Add a workspace, navigate between multiple ideas, and save discovery answers. Saved answers survive reload and continue to Prototype. |
| SR-02 | Generate and open an interactive prototype. Approval is unavailable until the current revision’s walkthrough is recorded. Changing the revision requires a new walkthrough. |
| SR-03 | One approval starts a build for the connected workspace. Studio prepares checks automatically, with no separate plan, path entry, or verifier configuration step. |
| SR-04 | Build shows changed project files and named work. Verify remains disabled during development and a development retry. Once verification begins, Studio shows current output and the result of each check. |
| SR-05 | Code, functional, security and performance checks run on the frozen candidate. Each check reports its own result. A failed or missing check keeps candidate review and publishing unavailable. Later checks still run when an earlier check fails. |
| SR-06 | All required checks passing unlocks Review. Publishing still requires authorization for the exact tested commit. Deploy and Operate remain unavailable until there is release approval and deployment evidence respectively. |

Use both a deterministic browser fixture and a real isolated build-and-verification fixture. Browser doubles establish UI behavior. A Docker fixture establishes execution and failure gating. Record these separately from a real Stable-dispatched self-build. Native-platform validation, where required, needs evidence from its target platform.
