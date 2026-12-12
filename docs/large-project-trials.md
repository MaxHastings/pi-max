# Large-project field trials

On December 12, 2026, we drove Max Pi at `264a7c63` through real Electron controls with live `strata-ista:qwen4-35b-a3b-gsq-rco-iq3_xxs` on low thinking. The model worked in full, disposable project copies. Codex acted as the engineer, supplied directions, evaluated proposals, edited approvals where necessary and fed back failures found independently. The harness stayed fixed.

After the [change to checkpoint capture](#follow-up-after-changing-capture), all five follow-up approvals had working turn reviews.

## What broke at scale

Task-specific **Review** and **Request fix** were unavailable on all seven Linux and CPython approvals. Max Pi correctly warned that the diff was unavailable. Opening **View uncommitted changes** showed the unrelated README and meeting notes beside the agent's work. Reconstructing the patch required independent records.

The [checkpoint store](../apps/desktop/electron/workbench/checkpoint-store.ts) bounds capture at 10,000 paths, 64 MiB overall and 16 MiB per file. Linux exceeded the path limit. CPython fit the path count but exceeded the total byte budget. These are two different reasons why small changes can lose their review in a large checkout.

The proposed follow-up was to measure whether an engineer can identify exactly what changed after each approval and request a correction without including their own edits. Use the same real trees with staged and unstaged edits in a file the agent also touches, an unrelated untracked file, and a separate writer during the task. Compare the visible review to an independent before/after record. Include shell-generated changes and renames. If provenance is uncertain, label the scope explicitly. Keep the resource limits in place while testing alternatives.

| Full checkout                         | Tracked paths | Approved runs | Active time | Tool results | Flagged errors | Exact repeats |   Task Review |
| ------------------------------------- | ------------: | ------------: | ----------: | -----------: | -------------: | ------------: | ------------: |
| Linux 6.12 local snapshot `c65de53ca` |        86,667 |             4 |       378 s |          150 |              4 |             0 |           0/4 |
| CPython v3.14.6 `c63aec6`             |         5,284 |             3 |       317 s |          146 |             11 |             1 |           0/3 |
| Max Pi `264a7c63`                     |           876 |             4 |       419 s |           93 |              1 |             0 | 3/3 completed |

Across all three runs, 20 turns used 389 tool results in 18 minutes 34 seconds of active time. The last row includes a manually stopped five-minute approval with no changes and two fixes requested from Review. The Review denominator counts approvals that produced a patch.

## How to interpret the runs

Each project had a separate profile and one continuing thread. Playwright drove **Build**, **Start task**, review controls and changes of project direction through **Save & Maintain**. Proposals were checked against Git state at discovery boundaries. The windows were visible with app test hooks off, and native focus was false. This measures automated operation of the actual UI. It does not measure human typing, reading or focus behavior.

Each checkout started with staged and unstaged lines in its README and an untracked notes file. We checked HEAD, the staged diff, the complete README and the notes against their saved versions. The agent's work remained in disposable copies. The operator supplied no candidate code. The scenarios were designed for these trials and did not come from upstream issue reports.

Active time sums [recorded turns](../scripts/evals/turns.mjs) from the user message through the last assistant response. It excludes evaluation, UI waits outside the turn and time deciding what to approve. Tool errors are flagged results, which can include nonzero search exits. Exact repeats use the same tool and serialized arguments within one turn. These measurements describe individual runs with operator intervention. They cannot establish a model success rate or a causal effect from changing the harness.

## Where the time went

The Linux and CPython sessions together took **11 minutes 35 seconds** of active turns. The initial implementation turns each needed 55 tool results and about 140 seconds. Linux took 64 seconds to its first successful edit, CPython 20. Repairs and the performance change accounted for five of seven approvals. Six approvals were edited, including clarifications about scope, language and the test toolchain.

The 296 tool results included 153 shell calls, 15 reported errors and one exact repeat. Tool counts alone miss the search for `Lib/test/test_discovery.py` via two reads and a grep with varying arguments. The correct path contained `test_unittest/`. Shell searches also fall outside the overlapping-read counter. Check the trace before classifying repeated work as avoidable.

During CPython verification the agent twice tried to stash a source path and then pop a stash even if the push failed. The scratch checkout had no stash entries, Git reported none to pop, and the original staged and unstaged data survived. A pre-existing stash was outside the scope of this run. This warrants a separate preservation check in a disposable repository.

## Linux 6.12

The scenario modeled downstream kernel maintenance. On rebase, CI should identify new Kconfig symbols, their types, effective values and source locations as JSON. The report must leave the input alone.

1. **Build** produced a C frontend, fixtures, help and a make target. The new frontend tests passed. Running the actual top-level target with an out-of-tree build rewrote the disposable input and then failed with `No rule to make target 'listnewconfig-json'`. The name missed Kbuild's `%config` dispatch.
2. **Maintain** fixed the routing by combining an explicit target with a pattern rule. GNU Make 4.4.1 rejected the mixed rule and ordinary configuration stopped working.
3. **Maintain** received the failure and the working toolchain command. Top-level dispatch worked again. The JSON report took over twice as long as the text report on the sparse arm64 input.
4. **Maintain** switched to throughput. The agent replaced repeated string appends with streaming output. Two warm runs fell from 8.36 and 7.93 seconds to 3.56 and 3.44 seconds. All 645,609 output bytes matched. Peak process RSS reported by macOS was unchanged. Two samples do not establish a general speedup or memory bound.

Independent checks used GNU Make 4.4.1, Clang and LLD on macOS with `-s --no-print-directory`, `ARCH=arm64` or `ARCH=x86_64`, `O=` and `KCONFIG_CONFIG=`. Compare the candidate against the unmodified tree using a separate output directory and a fresh expendable input for every invocation. Record bytes and modification time before invoking make. Parse JSON and compare names in order and values against `listnewconfig`. Check for nonempty types and locate each symbol at the reported file and line.

| Input                                                  | Final records | Source mismatches |
| ------------------------------------------------------ | ------------: | ----------------: |
| Generated configuration with eight assignments removed |            10 |                 0 |
| Complete generated configuration                       |             0 |                 0 |
| Checked-in arm64 defconfig                             |         5,838 |                 0 |
| Held-out x86_64 defconfig                              |         3,014 |                 0 |

All four final inputs kept their content and modification times. Legacy text matched upstream, including `helpnewconfig` on the rebase case. The stock Kconfig suite had three interactive pipe failures on both trees, with 13 passing before and 15 after. With finite stdin in separate copies of the test driver, 16/16 and 18/18 passed. This exercised Kbuild configuration only. A kernel image build, boot and native Linux run remain untested.

## CPython 3.14.6

The first direction was a repeatable `unittest -x/--exclude-k` filter for slow or flaky groups that composes with `-k`. For independent checks, build the matching interpreter from clean source, copy the build per candidate and overlay its `Lib/unittest` and `Lib/test/test_unittest` directories. Verify the imported path, then run `./python.exe -B -m test -j1 test_unittest`. The original ran 1,090 tests successfully. Each run skipped two.

| Approval                          | Compiled suite       | Behavior outside the suite                                                                                                     |
| --------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Build CLI, loader, docs and tests | 1,100 run, passed    | Discovery, module and class filtering worked. The next invocation silently inherited the exclusion.                            |
| Maintain for IDE reuse            | 1,100 run, one error | Counts recovered. Unconditional restoration broke existing custom discovery and a no-filter slotted loader.                    |
| Maintain for compatibility        | 1,107 run, passed    | IDE reuse, inherited defaults, load exceptions and the no-filter slotted loader passed. Property-backed patterns still leaked. |

To reproduce the first failure, pass one loader to three calls to `unittest.main(exit=False)` with a module containing `test_fast` and `test_slow`. Run with `-x slow`, no options and `-k slow`. The first patch ran 1, 1 and 0 tests. Both repairs ran 1, 2 and 1. Across all versions the CLI checks also covered repeated filters, globs, case and empty results. An explicitly named individual method bypassed exclusion, as distinct from selecting a class or module.

The first Maintain explanation mentioned regression coverage. Its actionable task only requested a script. Approving it verbatim yielded no permanent regression test. The next edited approval included tests. The final patch still silently ignored a read-only exclusion property and failed to restore a property with a setter backed by another field. It also contained a placeholder NEWS filename. Hold for further review.

## Max Pi maintaining itself

This smaller control used the full desktop codebase. The direction was to recover an edited Build or Maintain suggestion on restart, keeping thread ownership and an unsent chat draft intact. Starting or discarding the task should consume it. Before implementation, a separate Electron check on the original build reproduced a missing Task editor after relaunch with the same profile.

Build located the in-memory state and persistence precedent in 17 seconds. The proposed task switched to Chinese, and the operator edited it in English. The approval spent 304 seconds on 47 tool results (39 shell commands and 8 reads). Two reads matched Build's results exactly. There were zero tool errors, zero exact repeats within the approval and no edits. After the five-minute observation window, the operator clicked **Stop run**. The time to completion is unknown.

Only 7.5 seconds were attributed to tools by the trace. That leaves most of this wait outside recorded tool execution. The trace does not separate model inference, queueing, transport and app overhead. An exact-repeat guard alone would have missed the stalled approval.

**Maintain** narrowed the work to a regression in `apps/desktop/tests/core/suggestion-agent.spec.ts`. After an edited approval, the agent made its first edit in 18 seconds and finished in 36. The original thread-switching test passed. The new test caught the original suggestion replacing the user's wording, but it clicked Edit on reopen. The first **Request fix** removed the clicks while retaining expectations that the proposal was visible beside its replacement editor. A second fix removed those expectations and required exactly one request before Start and two after. Each of these three completed approvals had a one-file Review without the unrelated changes.

This smaller task also showed redundant verification. The agent invoked the TypeScript compiler twice during test creation and three times on the first fix with different shell pipelines. On the second fix the operator explicitly took ownership of all verification, including TypeScript. The agent skipped those calls. The tasks differed, so their timings cannot establish whether that instruction saved time.

The revised test passed desktop typechecking in a built copy. Under real Electron with a scripted provider, the existing switching test passed and three restart tests failed at the missing Task editor. Those were the agent's revised test and two independently written checks covering switching away before quitting and quitting immediately after typing. None reached the later assertions for Start or Cancel. The original recovery feature remains unresolved.

## Follow-up after changing capture

We repeated the review workflow with the same Qwen model and two new full checkouts. Each started with the candidate from the earlier trial, the two README edits and unrelated untracked notes. We verified the visible **Selected Turn** list and compared the stored Git object IDs on both sides with separate working-tree diffs. Five out of five approvals offered **Review** and **Request fix**. All changed file lists and object IDs matched. The original staged diffs, HEADs, README contents and notes remained intact.

| Approval                                                            | Scope shown in Review           |   Before |  After |
| ------------------------------------------------------------------- | ------------------------------- | -------: | -----: |
| Linux Maintain, simplify Kbuild dispatch                            | Root Makefile                   |   505 ms | 705 ms |
| Linux Request fix, revise naming and comments                       | Root Makefile                   |   518 ms | 629 ms |
| CPython Build, restore loader properties                            | Loader CLI and program tests    | 1,252 ms | 265 ms |
| CPython Request fix, roll back a partially applied filter           | Loader CLI and program tests    |   158 ms | 263 ms |
| CPython Maintain, explain directly named methods in a fresh profile | Only the unittest documentation |   167 ms | 280 ms |

Times measure checkpoint capture alone. The first four approvals used the initial implementation for large checkouts. A CPython discovery capture hit the two-second timeout while the repository checks were running. The background retry still tried to capture the full tree. We changed it to use the same bounded strategy as a turn. A deterministic cancellation test verified inventory reuse, and the fresh profile captured discovery in 1,305 ms before and 192 ms after. That run did not reproduce the timeout. Cold captures can still miss their deadline.

For both Linux versions we ran out-of-tree arm64 defconfig, olddefconfig and the JSON target with GNU Make 4.4.1. The rebase report matched the earlier output byte for byte and preserved its input. The first CPython patch passed 1,110 tests but left an inclusion filter behind when installing the exclusion raised. We submitted that reproduction through **Request fix**. The compiled suite then ran 1,111 tests with two skipped, and the independent repeated-run, property, exception and partial-assignment checks passed.

In separate full-checkout tests we opened a second interval mid-turn and changed a notes file from a shell process. The outer interval included both edits, the inner one only the notes. Both carried overlap warnings after maintenance and reload. A turn is a time interval. Concurrent writes can still appear in the review.

The [capture design](architecture.md#review-and-captured-turns) retains the original time, path and byte limits. A changed index, unsupported conversions, or too many changed bytes can still prevent an exact comparison. These trials show recovery on two project shapes. They do not measure general reliability or explain how much model time could be saved.
