# Visual design review in local Studio

Approve the supporting files as usual. A connected HTML entry point such as
`prototype/index.html` takes precedence over an index or separate static
references. Use a single unambiguous entry point. A lone named HTML reference
can be selected when the idea requests a prototype. Supply a self-contained
document up to 1 MiB. Simple relative stylesheet, classic script and PNG or JPEG
image references can resolve within the same ZIP or among direct uploads.
Remote dependencies, module graphs, navigation across separate pages and
backend services are outside this viewer. Use inline interactions and sample data.

Discovery classifies design systems, visual references and journeys and asks
the designer to produce a styled HTML document for UI work without a supplied
prototype. The summary screens describe the workflow, while the HTML controls
the visual review. Nonvisual work keeps its implementation report. Legacy
undecided drafts with a matching local discovery record can get a new revision
from approved HTML. Review decisions on old revisions are preserved.

Use **Test prototype** to try a first-time task. Compare Desktop and Mobile.
Reset clears the frame and Expand opens the same revision. Only enter synthetic
data. The frame runs scripts in a sandbox with an opaque origin, restricted
resource loading and no form submission. Studio keeps the document in local
workspace state under `designs`. The digest, provenance and journey are part of
the frozen revision. Restore that state on a new machine or repeat discovery.
The operator still decides whether the design is suitable before building.

## Browser verification

For visual builds through the standard candidate pipeline, the engine runs its
own browser script in a fresh offline container after the four project checks.
The dependency image must include Node 22+, Chromium at `/usr/bin/chromium`,
Playwright Core 1.66 or compatible under `/opt/ux/node_modules`, head, timeout
and tar. The tracked `forgegentic.verify/ux.sh` must start the actual application
on 127.0.0.1 port 4173 from an isolated checkout with no prior test output.
Keep the service in the foreground. The build agent receives these instructions.
Separately configured planned runs retain their own verification contracts.

The script compares the approved design and application at 1440 and 390 pixels,
tries the approved sequence of named buttons and links, and checks for visible
feedback and page overflow. Older drafts without a recorded journey use a
single starting action. Missing actions, missing expected text or horizontal
overflow fail verification. Visual differences, small targets and field labels
are review signals. The percentage measures mean colour difference on
downsampled screenshots. It cannot establish visual fidelity or usability.

The verification log records the path of `ux-<commit>.json` in the local
candidate attempt. It includes findings, steps, viewport metrics and base64 JPEG
images of the reference, application and successful outcome. Keep these records
private. Inspect them alongside functional results. The script is maintained
outside the candidate, but the dependency image and app launcher come from the
project. This is an automated check. Have a first-time reviewer try the real
installation unaided when human validation is required.

Open Verify or Review to compare desktop and mobile evidence for the selected
candidate. Choose the viewport to see the approved design, starting application
screen, result of a successful walkthrough and any relevant findings.

Desktop and mobile checks each start a fresh application container and browser session. For failed single-candidate checks, Retry verification reruns acceptance on the saved commit while preserving previous attempts. If the base changed, use Fix and rebuild.
