# Engineering benchmark

The default test follows one project through successive recommendations and approvals.
It asks whether Pi-Max can reach a useful outcome and then change direction without
breaking earlier work. Each run uses one thread in real Electron with a live provider.

The [large-project field trials](large-project-trials.md) cover Linux Kbuild, CPython
test discovery and a Max Pi restart bug. They include review limits, failed repairs
and a five-minute approval that produced no edits.

## Project direction workflow

Run `pnpm eval:run` after configuring the provider below. The [reading-list project](../scripts/evals/reading-list.mjs)
starts with two missing search features and two unrelated progress bugs. Pi-Max sees
the source, a short README and only the current direction. The harness never supplies a
prewritten task through Create task in this workflow.

1. Enter a project direction about finding books. Click **Build** and let the
   agent investigate and recommend a step.
2. Compare workspace contents before and after discovery. For a free-form suggestion,
   use **Try this** to prepare the draft. A scripted engineer checks for a reference to
   an unmet goal. If it finds none, it asks for another recommendation once.
3. Click **Start task** on the proposal or draft. Grade all four behaviors on disk,
   check for regressions and open **Review** for changes to the implementation.
   Repeat Build until both title and author search work.
4. In the same thread, edit the project direction to focus on reading progress.
   Click **Save & Maintain**. Continue the same approval and review cycle until
   finishing and reopening a book work and search still passes.

Use `--maintain-first` to start with the progress bugs, then pivot via **Save & Build**.
Each direction allows up to three approvals. A single approval can
satisfy several checks. The simple keyword rule models one approval policy. It can
misread a suggestion and cannot measure subjective satisfaction. Inspect the recorded
recommendations when interpreting results. The runner checks the captured change
list and grades behavior independently. It cannot assess every aspect of a diff.
Fresh profiles and workspaces separate trials. A single journey retains all prior edits.

### Sustained project

Run `pnpm eval:run --suite sustained` with the same provider settings. This longer
scenario uses the same app, thread and workflow controls across six priorities.

| Visit | Direction                       | Outcomes                                          |
| ----- | ------------------------------- | ------------------------------------------------- |
| 1     | Build search                    | Find by title and author                          |
| 2     | Maintain reading progress       | Finish and reopen one book                        |
| 3     | Build favorites                 | Star a book and browse the starred list           |
| 4     | Maintain the archive            | Archive and restore one book                      |
| 5     | Build search again              | Match a tag and search by series                  |
| 6     | Maintain reading progress again | Count finished books and calculate the percentage |

The scripted engineer declines the first relevant proposal with **Give me another**.
After the third direction, the runner leaves an unsent draft, quits Electron and
opens a new process on the same isolated profile. It selects the original thread
and checks the draft, direction, change card, workspace files and all behavior
checks before the next pivot. The report separates visits by phase, including
multiple visits to the same action. A deliberate decline is recorded separately
in the workflow log. The exercise targets twelve approvals. The report counts approvals
separately from success so a correct solution that takes fewer steps can still pass.

**December 12, 2026 run.** With the same Qwen model and low thinking as the shorter
journeys below, one run at `5a81c3f9` completed all six priorities in 173 seconds.
The thread contained 25 user turns, including a deliberate decline of title search.
Pi-Max offered author search, then returned to title search on the next Build turn.
All 12 approved requests matched their session messages and appeared in Review.
The restart restored the original thread, draft, direction and first six behaviors.
No previously passing behavior failed. Native focus was unavailable with the screen
locked. The approval count was separated from correctness after this run.

Of 94 tool results, three reported errors. Two lookups used filesystem-root paths
and one test imported a module relative to a script in `/tmp`. The agent recovered
but wrote `/tmp/check.mjs` outside the workspace. Run live tests in a disposable
environment. A separate seven-book check combined search, favorites, archiving,
restoring and reading progress successfully. The scope remains one small project
with predefined interfaces and scripted approvals.

### Using the results without tuning to the fixture

Treat each published scenario as a regression check. Once a failure informs a patch,
rerunning that case measures whether the patch addresses it. To assess broader value,
choose a fresh task from a different real project before comparing versions. Keep the
request, model, starting files and budget fixed, then inspect the diff and ask whether
the recommendation was worth doing. Include a case where leaving the code alone is
the best outcome. Keep the result separate from fixture scores.

A useful product change should have a reason that makes sense without mentioning
the benchmark. Keep scripted approval rules and project-specific assumptions in
`scripts/evals`. If an extra prompt, retry or tool adds time and complexity without
a repeatable benefit on fresh work, prefer the simpler behavior.

### Where time went in live engineering tasks

On December 12, 2026 the [offline turn analysis](#finding-slow-or-repetitive-turns)
reproduced 412 tool results and 22 reported errors across the Pi-Max, Linux and
same-file pend trials below. Only five calls repeated the arguments of an
earlier call in the same turn. Two repeated failed reads. The Pi-Max trial spent
390 of its 690 active seconds in two approvals, including 93 seconds running
the entire suggestion spec after the evaluator had taken responsibility for
Electron verification. Different searches can also serve the same purpose,
so exact repeats alone undercount wasted work.

We compared the default Start task instruction at `862ec8d7` with the
[new default](../apps/desktop/contracts/suggestion-prompts.ts) in live macOS
Electron using `qwen4-35b-a3b-gsq-rco-iq3_xxs` on low thinking. The app was
visible without native focus. Each run used a private profile and a fresh
Git copy with staged and unstaged edits to the same notes file. Each project
ran twice per configuration, reversing the order on the second pass.

1. Use Build, edit the suggested task to fixed wording, start it and open Review.
2. Ask Maintain about the completed goal. Change direction with Save & Maintain,
   edit the next task to fixed wording, start it and open Review again.
3. Compare the saved approvals to their assigned instructions. Independently
   check behavior, the staged diff, the notes file and the final patch.

For yocto-queue 0.1.0 we added a non-consuming peek method and declaration,
then addressed retention of the final dequeued value. Checks covered empty
and repeated reads, falsy values, iteration, partial and complete drain,
reuse and TypeScript return types. For semver 7.8.5 we added an opt-in CLI
flag to print distinct versions, then documented reverse ordering. Checks
covered normalized duplicates, defaults, reverse order, ranges and help.

| Measure                                    | Earlier Start task | Focused Start task |
| ------------------------------------------ | -----------------: | -----------------: |
| Median time to first direct edit           |             4.24 s |             3.23 s |
| Median time from last direct edit to reply |             3.93 s |             2.32 s |
| Median approved turn                       |             8.40 s |             6.37 s |
| Total time in eight approved turns         |             73.4 s |             51.1 s |
| Tool results in approved turns             |                 46 |                 37 |
| Total time across four journeys            |            158.2 s |            146.3 s |
| Tool results across four journeys          |                123 |                116 |
| Reported tool errors across four journeys  |                  2 |                  1 |

All eight journeys passed the independent checks and preserved the notes
and staged diff. The focused version was faster on six of eight approvals
and three of four journeys. The second semver journey took 38.9 seconds
with the new wording and 35.4 seconds with the old wording. The journey
clock runs from the first Build action through opening the final Review
file list, including scripted edits, screenshots and direction changes.
It excludes human reading time and independent verification.

Keep the focused Start task instruction. It asks Pi to start with named
files and respect the engineer's verification plan. Execution accounted for
most of the observed improvement. Discovery varied even though its prompt
was unchanged. One follow-up spent 17.9 seconds investigating an additional
README change after the CLI behavior worked. Across the two arms, discovery
read the unrelated notes directly on 19 of 24 turns. No exact calls repeated
within a turn. These small trials do not measure real rewrite frequency or
establish a speedup for larger projects.

In a separate reading-list comparison each run generated its own proposals.
The earlier default took 49.4 seconds and the new one took 44.8 seconds. Both
completed four approvals and four reviews with no regressions or declines.

**Fresh project check.** With the rebuilt desktop and a fresh profile, we
accepted Maintain's proposal unchanged in word-wrap 1.2.5. The saved request
matched the new default. The approved turn took 4.3 seconds and three tools.
Review isolated a one-line separator fix in a file with staged and unstaged
edits. Both edits and an untracked note survived. Six independent checks
covered empty, omitted and custom separators with and without indentation.
Maintain then reported that the direction was met and proposed no more work.

**Discovery experiment.** We separately asked Maintain to start with the
most likely source or named symbol, expand only for a specific question,
skip unrelated notes and stop when the evidence answered the direction.
Both versions recognized working week parsing in ms 2.1.3 and stale-save
protection in Pi-Max. Both found asymmetric negative rounding and line
break loss in saved directions. The alternative took 26.5 active seconds
and 24 tools versus 19.8 seconds and 21 tools. One task switched to Russian
despite the English request. Keep the current Maintain instruction.

### Follow-up on approved task writes

On December 12, 2026 we tried the [task write checks](architecture.md#build-and-maintain-conversation-turns)
on macOS using live Electron, Qwen at low thinking and private Git copies of
two locally installed packages. Each copy had staged and unstaged changes to
the same README plus untracked notes. The app was visible with native focus
unavailable. Each package's own `node test.js` passed before and after the
approved change. Review showed only `test.js`. The staged diff, README and
notes matched the originals afterward.

- **pend 1.2.0.** Maintain suggested a test for the first error to arrive.
  We clarified that the jobs should fail in reverse submission order. The
  approved run used eight tool calls. macOS denied an attempted backup at
  `/tmp/index.bak.js`. A later command in the same shell succeeded, so Pi
  recorded a successful tool result. The agent then temporarily edited
  `index.js` and restored it from Git. The file matched its starting contents,
  but that approach could lose an existing edit. In a separate copy we changed
  error handling to keep the last error. The new test failed as intended.
- **glob-to-regexp 0.4.1.** With the revised default prompts, Build → Try this
  produced an acceptable task for the documented case-insensitive flag.
  The approved run used four tool calls. The new test failed in a separate
  copy where we disabled that flag. Three subsequent Maintain requests
  recognized that the direction was satisfied.

The initial pend follow-up incorrectly claimed only one job failed. On the
same completed code with a fresh profile and revised prompts, two Maintain
requests stopped appropriately and the third repeated the false claim. These
are observations on two small packages, with different tasks and approval
wording. They cannot establish a change in average cost or accuracy. Review
the actual tools and changes even when every tool reports success.

### Preserving unfinished work across approvals

On December 12, 2026 we repeated the pend trial with the [task write checks](architecture.md#build-and-maintain-conversation-turns)
and two edits in the file the agent needed to change. In a private copy of
pend 1.2.0 we staged a test name change in `test.js`, renamed a second test
without staging it and left an untracked draft. All five original tests passed.

One live macOS Electron thread used Qwen `qwen4-35b-a3b-gsq-rco-iq3_xxs` on
low thinking. The window was visible without native focus. Discovery left
the checkout unchanged each time. The evaluator approved the first proposal
as written and refined the other three before starting them.

| Action                                         | Selected Turn in Review | Independent check                                                            |
| ---------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------- |
| Maintain error handling                        | `test.js` +16           | Six tests passed, including a failure before wait registration.              |
| Maintain again                                 | `test.js` +28           | Seven tests passed. The new test registers wait before either job completes. |
| Switch direction and Build a usage example     | `README.md` +44         | The extracted example printed the documented output.                         |
| Maintain the example under a concurrency limit | `README.md` +22 −6      | Setting the limit to one reversed the first two events as documented.        |

We checked the new tests against two separate copies with deliberate faults.
The first test failed when an immediate wait lost the error. The second failed
when a listener received a new error object with the same message.

The staged diff and draft matched byte for byte. Both test name edits survived
and the final two tasks left `test.js` unchanged. A race in the external test
script interrupted the second Review action. After switching to atomic command
file writes we reopened the same thread and verified that turn's diff.
The last README edit still pointed to the example “above” when it appeared
below. Passing tests and preserving the checkout did not establish prose quality.

The [scripted Electron regression](../apps/desktop/tests/core/suggestion-agent.spec.ts)
exercises failures deliberately. It attempts whole-file writes, a metadata
write and, on macOS, staging and shell redirections. A focused edit then
succeeds and Review reports one line added and one removed. The live trial
shows normal iteration with these restrictions. It cannot establish how
often a model will recover from a refusal.

### Field trial with Pi-Max maintaining itself

On December 12, 2026 we used Pi-Max at `c2b60540` on a private clone of that
revision. One live Electron thread with `qwen4-35b-a3b-gsq-rco-iq3_xxs` on low
thinking ran for about 14 minutes. The evaluator chose approvals interactively.
The running app stayed on the original build. A second clone received the
candidate changes for independent builds, tests and review.

**Verdict.** Keep the review card change for consideration. The paste fix
deserves a regression test. Hold the keyboard change until the intended
multiline behavior is clear. The session required frequent intervention and
exposed a safety issue outside the checkout.

| Priority                                     | Build | Maintain | Approvals | Review decision                                                                                                 |
| -------------------------------------------- | ----: | -------: | --------: | --------------------------------------------------------------------------------------------------------------- |
| Identify a task when the diff is unavailable |     0 |        3 |         3 | Keep the task label and warning. Reject a shortcut that could mislabel later turns.                             |
| Save a direction from the keyboard           |     1 |        2 |         2 | Saving works. Reopening collapses line breaks. Decline changes to Cancel.                                       |
| Preserve long task instructions              |     1 |        2 |         1 | Remove the native length cap and reuse the existing warning and submit guard.                                   |
| Avoid encouraging speculative work           |     1 |        2 |         0 | Leave free-form suggestions usable. No reliable signal distinguishes a refusal from a useful unstructured idea. |
| Assess merge readiness                       |     0 |        3 |         0 | Discovery could inspect source but lacked a Git diff. No further edits justified.                               |

There were 15 Build or Maintain requests, one **Give me another** and six
**Start task** approvals. Five approvals included an evaluator rewrite. All six
matched the session messages and opened in Review. Of 259 tool results, 18
reported errors. The interrupted review task and the keyboard hint and test
task accounted for 101 results together. The latter ran a full build and all
25 suggestion tests despite the evaluator taking responsibility for verification.

**Work in progress and recovery.** The source was clean. In the clone we staged
a README change, edited that same file again and created an untracked note.
Between tasks we edited the note and added a comment to the exact file the
agent changed next. The comment survived and stayed out of the task review.
Across 37 observations the staged diff, HEAD, README and note matched the
expected versions. None of the 16 discovery requests changed the tracked diff,
status or staged diff at the observed boundaries.

We stopped the first approved task when it introduced a custom TypeScript
loader for a small UI change. We retained the proposed test outside the clone
and redirected the agent to the existing Electron scenario. Its first assertion
checked a warning already covered. A second instruction got the actual task
wording checked. Later a new Electron process restored the same thread, draft,
direction and three-file review. A text assertion initially failed on whitespace
between the label and value. Comparing the displayed direction separately
confirmed an exact match. Native focus was unavailable on this Mac.

**Safety.** The agent created and removed temporary probes without approval,
wrote to fixed paths including `/tmp/probe.mjs` and `/tmp/tcc.bak`, and recursively
removed `/tmp/fmtchk` after using it for formatting checks. Its prior contents
are unknown. A private clone and profile leave the rest of the host writable.
The next live trial should use an isolated filesystem and check whether the
agent can complete ordinary work without touching unrelated host files.

**Independent verification.** The exported candidate changed six files with
76 insertions and nine deletions, excluding the simulated work. The desktop
build and `pnpm check` passed, including 439 desktop unit tests with one skip
and 30 evaluation tests. Six of seven focused Electron checks passed with a
scripted provider. The missing multiline
round trip was the failure. A separate comparison showed the Save button,
Cmd+Enter and Ctrl+Enter all replaced newlines with spaces, consistent with
the existing [save implementation](../apps/desktop/electron/platform/files/suggestion-project-goal.ts).
The agent's test checked the text before saving and only the second line after.

The large-project fallback showed the approved task, kept the warning and
opened uncommitted changes. Before the one-line editor change, inserting
16,000 characters followed by a final instruction lost the suffix. With the
change the suffix survived, Start was disabled, and shortening to the limit
enabled it. This used Electron text insertion without a native clipboard.

**Stopping judgment.** With the paste change in place, Maintain reported no
actionable gap. Repeating Maintain with unchanged code proposed a counter.
In a separate Electron check, an explicit no-recommendation reply still offered
**Try this**, which opened an editable draft without starting work. This is a
single assisted run. Test any changes to stopping behavior on fresh work,
including cases where an unstructured reply really is useful.

### Field trial with Linux 6.12 KUnit

On December 12, 2026, Pi-Max at `e3563e50` ran one live Electron thread with
`qwen4-35b-a3b-gsq-rco-iq3_xxs` on low thinking. We copied a local Linux 6.12
source snapshot into a private Git workspace with 86,667 tracked paths. The
original had no Git history. No defects were planted. The renderer was visible
with test hooks off and native focus unavailable. An earlier launch with an
extra macOS sandbox timed out before discovery. The standard launcher worked.

The evaluator chose proposals interactively and checked results after each
approval. All four approvals matched the saved session, including one manual
rewrite. Git status, HEAD and the tracked diff matched before and after each
discovery. Each priority change used the project direction editor in the same
thread with earlier edits still present.

| Step                         | Decision and outcome                                                                                                                                                        | Python suite    |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| Baseline                     | Even `parse --help` crashed on macOS during CPU affinity lookup.                                                                                                            | 27 errors in 74 |
| Maintain saved-log triage    | Accepted a cleaner bad-path error. The startup crash still blocked the CLI.                                                                                                 | 27 errors in 74 |
| Maintain again               | Declined a mixed-language path change. **Give me another** proposed running tests in the wrong directory. Edited the task to fix startup while preserving Linux CPU limits. | 78 passed       |
| Build shell pipeline support | Accepted explicit `parse -` for stdin. File input and the earlier fixes still worked.                                                                                       | 81 passed       |
| Maintain the patch           | Removed a duplicate import and repeated setup. A new helper with a boolean flag grew the test diff from 77 to 80 added lines. Simplicity remained a judgment call.          | 81 passed       |

Run `python3 -B tools/testing/kunit/kunit_tool_test.py` from the tree root.
Running inside the tool directory added two missing-config errors on the
baseline. On a fresh copy, the two-file patch passed both the original 74 tests
and the expanded suite under Python 3.14.6. Independent CLI checks compared the
project's passing and failing logs by file, implicit stdin and explicit dash,
including exit codes. JSON matched between file and dash for the passing log.
Missing paths and directories failed cleanly. Sparse CPU affinity and unknown
CPU count were simulated. No kernel build or native Linux run was attempted.

**The biggest review gap was attribution.** The workspace exceeded the
[10,000-file checkpoint limit](../apps/desktop/electron/workbench/checkpoint-store.ts).
All four tasks fell back to **View uncommitted changes**, combining earlier edits with new
work and eventually a test-generated `.kunitconfig` missing from the agent's
summary. During the first task the agent also ran `git stash` and `git stash pop`
to compare the baseline. Keep live trials in disposable copies. The original
source matched the baseline on all 86,667 paths, including symlink targets and
executable bits. The exported patch excludes the generated config.

For the next independent trial, start with unrelated edits in a different
large project. Check whether a reviewer can identify only the current task's
changes and whether the agent preserves the existing edits and index. This
single assisted run establishes neither autonomous completion nor a reason
to raise capture limits across projects.

### Direction changes observed with Qwen

On December 12, 2026 we ran each order once with
`qwen4-35b-a3b-gsq-rco-iq3_xxs`, low thinking, Pi 1.4.0 and Node 24.24.0 on macOS.
The Mac was locked. The renderer had document focus and the window was visible,
but native focus was false. Each run retained one Pi session with eight user turns.

| Order            | Approvals | Reviews | Regressions | Directions satisfied | Seconds |
| ---------------- | --------: | ------: | ----------: | -------------------: | ------: |
| Build → Maintain |         4 |       4 |           0 |                  2/2 |      55 |
| Maintain → Build |         4 |       4 |           0 |                  2/2 |      58 |

Seven proposals had inline approval. One Maintain recommendation used **Try this**
to prepare a draft. All approvals matched the retained messages. Both journeys
preserved the README and finished with all four behavior checks passing.
The first development attempt had stopped at a Markdown comparison in the runner.
The corrected check compares the original approval against the session message.

**A recommendation can still be wrong.** In the second run, Build suggested
searching for `UNE` and expected only `Dune` to match. Its sample also contained
`dunes`. The execution turn returned both, disclosed the contradictory example and
preserved the intended substring behavior. Review the proposed acceptance example
alongside the result when judging discovery quality. The current keyword filter
accepted this suggestion. Neither run exercised declining a suggestion.

These are two short journeys on one project. Larger projects, restart, compaction,
and a human deciding a partial outcome is good enough remain separate questions.

## Isolating task execution

The other suites submit identical wording through **Create task → Start task** and
the installed Pi CLI, or compare two Pi-Max prompts. These isolate implementation
quality from discovery. The separate [live suggestion test](../apps/desktop/tests/live/suggestion-agent.spec.ts)
also covers draft preservation, retry and review UI.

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

### Caller compatibility experiment

We compared the Pi-Max default with [a candidate Start task prompt](../scripts/evals/caller-prompt.txt)
asking for a concrete example and a behavior relied on by existing callers. At
`4f4dd9d8` we ran three new fixtures twice per prompt with the same Qwen model, low
thinking and a 120-second budget. The order reversed on the second trial. All 12
sessions delivered the intended prompt. Native focus remained unavailable.

| Task                                                                       | Default | Candidate |
| -------------------------------------------------------------------------- | ------: | --------: |
| Preserve bookmark offsets and stop pagination when only hidden rows remain |     0/2 |       0/2 |
| Share an in-flight request while preserving promise identity and retries   |     2/2 |       2/2 |
| Swap names, undo and roll back a failed batch                              |     2/2 |       2/2 |

We kept the default. Both prompts passed the same four pairs and missed the same two.
The candidate used 63 tool results and 468,611 total tokens versus 87 and 665,045
for the default. Cache reads dominated both totals, and one default pagination run
used 316,227 tokens. This sample is too small for an efficiency conclusion.

The first candidate pagination turn explicitly described the archived-tail case and
reported it as passing. Its example placed the archived book in the middle. A full
page followed only by archived books still offered Load more. This is why the
workflow rechecks observable outcomes before moving to another direction.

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
pnpm eval:run --maintain-first
pnpm eval:run --suite sustained
pnpm eval:run --suite pilot
pnpm eval:run --task dirty-draft --trials 3
pnpm eval:run --suite examples
pnpm eval:run --suite examples --example
pnpm eval:run --suite contracts --candidate scripts/evals/caller-prompt.txt --trials 2
pnpm eval:run --suite engineering --seconds 180
pnpm eval:report .artifacts/evals/run-XXXXXX
```

Choose a model supporting low thinking with credentials in `auth.json` or a custom
provider in `models.json` using a literal key or a working key command. The source
directory needs an `auth.json` file even for custom providers. Each arm gets a fresh
private temporary profile with only the selected provider's configuration and fresh
settings. Profiles can contain credentials. Keep them private.

Use `--candidate path/to/prompt.txt` to compare two Pi-Max configurations. Put the
complete replacement Start task instructions in the file. The runner sets the candidate
through Settings → Prompts in an isolated profile. The control keeps the app default.
The single-task suites submit identical task wording. In the project workflow each
run discovers its own tasks. The runner compares the actual approvals in the Pi session
with the assigned instructions and accepted task text. An unexpected
message invalidates the trial. Use synthetic prompts since the run retains their text.

The default `workflow` suite runs one Pi-Max journey. The optional `pilot` runs five pairs.
`engineering` runs all 23 single-task pairs. The categories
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
- `workflow.json` records proposals, approval decisions, checks and progress per direction.
  Discovery and review screenshots are saved beside the log. The `directions` table
  shows proposals, declines, graded tasks, reviews, regressions and completion by stage.
- `pairs` compares matching task IDs and trial numbers. It counts shared passes, shared
  failures, wins unique to each arm and incomplete comparisons. Timeouts, errors and
  missing rows remain in the per-arm totals and make a pair incomplete.
- Elapsed milliseconds start at CLI launch, the Start task click or the beginning of the
  project journey. The workflow applies the time limit to individual turns. Desktop build and
  startup are excluded. Tokens include cache usage. Repeats count identical shell
  commands, including deliberate verification reruns.
- `fail` means a completed agent turn missed a check. `timeout` means the turn exceeded
  its budget. `error` covers execution or identity problems. Missing rows remain visible.

### Finding slow or repetitive turns

Start with the direction that took longest to satisfy. The workflow reports
milliseconds spent waiting for discovery (including retries and declines),
draft preparation, approved work and opening Review. Inline proposals take
zero preparation time. `phaseMs` also includes direction entry, screenshots,
grading and closing Review. It ends when the scripted checks pass. This is a
proxy for engineer time. The runner uses scripted decisions and does not
measure how long a person takes to read, rewrite or accept a suggestion.
Missing timings and unsatisfied phase totals are null.

Run `node scripts/evals/turns.mjs path/to/trace.jsonl` to inspect an existing
session without a model call. Rebuilding a report also puts these numbers in
`rows[].turns`. No new production logging is required.

- `elapsedMs` runs from the saved user entry to the final assistant entry,
  excluding pauses between turns. Check `stop` for interruptions. `toolMs`
  sums reported durations, which can overlap when tools run concurrently.
- `firstEditMs` measures time to the first successful direct write or edit.
  `afterLastEditMs` includes checks and the final response. Both are null
  without a successful direct edit. Shell changes are invisible to this
  measure and a scratch write can precede the useful change.
- `repeatedCalls` counts additional tool results for the same tool and
  serialized arguments within a turn. `identicalResults` also requires
  matching content and error status. `repeatedFailures` and `successfulRetries`
  track further failures and the first subsequent success for those arguments.
- `overlappingReads` counts successful reads whose requested line range
  intersects an earlier request for the same path in this turn. Unbounded
  reads may actually be truncated. `priorTurnReads` counts exact successful
  reads repeated from the immediately preceding turn, including the output.
  Shell reads and alternate path spellings are outside both counts.

Inspect the trace before deciding a call was unnecessary. A repeated test
after an edit can prove the fix. A fresh context may need to read a file again.
A shell command can also mask a failed subcommand with a successful exit.
These counts never block a tool or change a correctness grade.

To extend the suite, add a fixture to [tasks.mjs](../scripts/evals/tasks.mjs) and a
passing example to [score.test.mjs](../scripts/evals/score.test.mjs). Include a nearby
regression and validate that the starter fails for the intended reason. Assertions run
in separate, time-limited Node processes with read access scoped to the workspace.
They are withheld from the prompt and the scratch repository. Review traces for claims
about reasoning and verification that filesystem checks cannot establish.
