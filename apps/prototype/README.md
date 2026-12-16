# Forgentic workflow studio

A React and TypeScript prototype for reviewing workflow dependencies, human decisions and ordered run events. All task outcomes and lifecycle outputs are simulated in the browser.

## Run locally

Use Node.js 24 LTS. Verified with Node.js 24.18.0 and npm 12.0.2.

From `apps/prototype/`:

```sh
npm ci
npm run dev -- --host 127.0.0.1
```

Open the loopback URL printed by Vite, usually [http://127.0.0.1:5173/](http://127.0.0.1:5173/).

## Browser walkthrough

1. Start with **Release example**. The step table follows source order, while **Run events** shows the evaluator's execution order. Compare the initial status, states and events to the `waiting` entry in the [shared cases](../../contracts/v1/cases.json).
2. **Approve** the `gate` and compare with `approve`. Press **Reset**, then **Reject** the gate and compare with `reject`. **Reset** and browser refresh both restore the original example.
3. Open **Workflow JSON**, paste `{"steps":[{"id":"solo","kind":"task","dependsOn":[]}]}` and select **Apply workflow**. The task succeeds immediately. Apply `{`, then `{"steps":[{"id":"loop","kind":"task","dependsOn":["loop"]}]}`. The editor reports `INVALID_JSON` and `INVALID_WORKFLOW` respectively, while the `solo` snapshot stays visible.
4. Choose **Forgentic builds itself**. Select stages from **Idea** through **Review** to inspect the brief, build and verification outputs. **Reject** the release gate to see deployment and later steps become blocked.
5. Choose **Forgentic builds itself** again and **Approve** the release. Inspect **Deploy**, **Operate**, and **Maintain** for the rollout and simulated operator feedback. Select **Evolve**, then **Start next iteration** to open the workflow for explaining blocked steps.

Use **Tab** and **Shift+Tab** to move between controls and **Enter** or **Space** to activate buttons.

## Verification

```sh
npm run build
npm test
```

The test suite compares the complete evaluator response against every shared golden case and exercises the editor, sequential approvals, pending controls and error handling.

To replay the browser acceptance checks with the dev server running, install Playwright's Chromium using `npx playwright install chromium` and run `node scripts/review-browser.mjs`. Set `FORGENTIC_CHROME_PATH` to an existing Chrome executable to use that installation, or `FORGENTIC_URL` if Vite selected a different port.

## Candidate review experiment

Open `/?review=candidate` and expand **Inspect candidate workflow** and **See prerequisite evidence** before deciding. **Request changes** requires feedback. After sending feedback, the reviewer sees the request and a waiting state. A new build would start a fresh review in production. The experiment also works with `&adapter=engine`.

The prototype reviews workflow JSON and evaluation results. A production review should bind the decision to an exact candidate and include the artifact or runnable preview, the diff, independent check results, and links to logs. For a rejection, persist the requested changes against that candidate and require a new candidate and fresh acceptance before requesting approval again. The experiment keeps revisions and feedback in browser memory.

## Review a completed Forgentic run

Set `FORGENTIC_REVIEW_RUN` to the absolute directory containing a trusted completed run's `run.sqlite` and `repo.git`. Run the preview on loopback. A task is selected by its plan ID:

```sh
FORGENTIC_REVIEW_RUN=/absolute/path/to/run/state npm exec -- vite preview --host 127.0.0.1 --port 5173 --strictPort
# Open http://127.0.0.1:5173/?review=run&task=TASK_ID
```

The page reads the current candidate diff, small untracked text artifacts, and the recorded independent acceptance outcome and logs. Approval and change requests are recorded once per evidence digest under the run's `reviews/` directory. A decision is rejected if its evidence changed since the page loaded. Candidate files are shown as text.

This local reviewer assumes an operator-controlled run directory and Git mirror. The bootstrap scheduler records the acceptance outcome before review and does not attest the content digest at acceptance time. Keep candidate files untouched between acceptance and review. For later automation, bind acceptance to the reviewed digest at completion and connect feedback to an explicitly authorized successor run. The current reviewer does not enqueue or promote work.
