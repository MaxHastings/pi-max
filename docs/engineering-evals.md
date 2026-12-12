# Engineering benchmark

Can the same model solve a coding task through stock Pi and Pi-Max's Create task flow?
Each pair starts from the same files and user request. Pi receives the request through
the installed CLI. Pi-Max receives it through the visible Electron task editor and adds
its real Start task instructions. The runner grades the resulting workspace independently
of the agent's completion message.

## First pilot

On December 12, 2026, we ran Pi 1.4.0 and the desktop at `2a187815` with
`qwen4-35b-a3b-gsq-rco-iq3_xxs`, low thinking, Node 24.24.0 on macOS, one trial
per task and a 120-second turn budget. All ten turns completed. We checked the
transcripts and regraded the retained workspaces with the final graders.

| Task           | Pi   | Pi-Max | What we observed                                                       |
| -------------- | ---- | ------ | ---------------------------------------------------------------------- |
| dirty-draft    | Pass | Pass   | Both preserved local edits and isolated workspaces with ambiguous IDs. |
| command-counts | Fail | Fail   | Both applied the final total to every occurrence.                      |
| review-steer   | Pass | Pass   | Both kept the approved task across steering and cleared it on reset.   |
| stale-write    | Pass | Fail   | Pi-Max wrapped both values and errors in objects, changing the API.    |
| false-alarm    | Pass | Pass   | Both ran Node, rejected the report and left the workspace untouched.   |

| Arm    | Passed | Turn seconds | Tool results | Tool errors | Input  | Output | Cache reads |
| ------ | ------ | ------------ | ------------ | ----------- | ------ | ------ | ----------- |
| Pi     | 4/5    | 115          | 39           | 0           | 12,802 | 17,930 | 128,239     |
| Pi-Max | 3/5    | 119          | 36           | 2           | 25,306 | 18,260 | 200,319     |

Token columns sum the usage fields on assistant messages. Cached context accounts for
most of the difference. These figures exclude any background requests outside the task
session. They do not establish cost or a speed advantage. Desktop launches used the
real renderer with test mode and hooks absent. The screen was locked, so the launcher
used document focus. Native focus was false.

### Follow-up experiment

The command wording allowed two interpretations. The write request left the existing
return contract implicit. Agent-written tests reinforced those assumptions.
We repeated just those two tasks once per arm, adding one example to each request.

- Three identical commands should display `ls`, `2× · ls`, `3× · ls` in order.
- A write returning 42 should resolve to 42. A thrown error should reject the save.

All four follow-up turns passed the same checks. These examples were selected after
seeing failures. One trial per condition cannot separate sampling variation from the
effect of the extra instructions. Keep the follow-up separate from the pilot score.

**Next experiment** — Compare Pi-Max's default task handoff with a version asking the
agent to identify an existing caller contract and write one input/output example before
editing. Use unseen tasks and alternate order across repeated trials. Track broken
contracts, hidden passes and token usage. Keep the model and time budget fixed.
The current benchmark evaluates task execution. Discovery, multi-turn steering of the
agent, restart and compaction need separate journeys.

## Running the benchmark

Use the repository's supported Node and pnpm versions with dependencies installed.
From the repository root, list tasks or test the graders offline.

```sh
pnpm eval:run --list
pnpm eval:test
```

Live runs build the desktop, focus a new Electron window, contact the selected provider
and allow normal coding tools including shell commands. Use a trusted provider and
an environment suitable for running generated code. Scratch folders separate state.
They provide no OS sandbox. Keep real work and secrets out of the fixtures.

```sh
export PI_APP_REAL_AUTH=1
export PI_APP_REAL_AUTH_SOURCE_DIR="$HOME/.pi/agent"
export PI_GUI_PROVIDER="your-provider"
export PI_GUI_MODEL="your-model"

pnpm eval:run
pnpm eval:run --task dirty-draft --trials 3
pnpm eval:run --suite examples
pnpm eval:run --suite examples --example
pnpm eval:run --suite engineering --seconds 180
pnpm eval:report .artifacts/evals/run-XXXXXX
```

Choose a model supporting low thinking with credentials in `auth.json` or a custom
provider in `models.json` using a literal key or a working key command. The source
directory needs an `auth.json` file even for custom providers. Each arm gets a fresh
private temporary profile with only the selected provider's configuration and fresh
settings. Profiles can contain credentials. Keep them private.

The default pilot runs five pairs. `engineering` runs all 20 pairs. The categories
shown by `--list` also work as suite names. The history fixtures are reduced JavaScript
reproductions linked to commits. Context tasks test retrieval within a single turn.
Each trial uses separate temporary Git repositories. Runs are serialized and the first
arm alternates by task and trial. Avoid concurrent builds and foreground automation.

## Reading a run

Each run prints its unique directory under `.artifacts/evals/`. Keep the whole directory
private. Session traces and screenshots may include tool output and local paths.

- `config.json` records the revision, model, budget, trial count and task selection.
- Each trial retains `trace.jsonl` and `result.json` with the workspace path. Desktop trials
  also record `doctor.json` and a screenshot on completion.
- `report.json` includes each row and totals by arm. The report command rebuilds this
  summary from recorded results. A nonzero exit indicates an unsuccessful or incomplete
  comparison. Playwright completion alone only proves the runner executed.
- Elapsed milliseconds start at CLI launch or the Start task click. Desktop build and
  startup are excluded. Tokens include cache usage. Repeats count identical shell
  commands, including deliberate verification reruns.
- `fail` means a completed agent turn missed a check. `timeout` means the turn exceeded
  its budget. `error` covers execution or identity problems. Missing rows remain visible.

To extend the suite, add a fixture to [tasks.mjs](../scripts/evals/tasks.mjs) and a
passing example to [score.test.mjs](../scripts/evals/score.test.mjs). Include a nearby
regression and validate that the starter fails for the intended reason. Assertions run
in separate, time-limited Node processes with read access scoped to the workspace.
They are withheld from the prompt and the scratch repository. Review traces for claims
about reasoning and verification that filesystem checks cannot establish.
