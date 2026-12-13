# Does Pi-Max need Rust?

[Watch the 90-second film](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.8/Pi-Max-Lighter.mp4) · [Watch the 36-second desktop experiment](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.8/Pi-Max-Rust-Pivot.mp4) · [Download Preview 8](https://github.com/MaxHastings/pi-max/releases/tag/pi-max-v1.0.2-preview.8)

**Keep the file tree in TypeScript. Test the native window further.** These decisions came from two different experiments on one Apple M1 Pro running macOS 26.6.2. Preview 8 still runs Electron. It adds no Rust dependency.

## The work inside Pi-Max

> Make Pi-Max lighter and faster on large projects. Measure first. Is Rust worth it?

We recorded Pi-Max from launch with live Qwen in an isolated copy of Preview 7. A scripted operator used the visible desktop controls to enter the direction, edit proposals, approve tasks and review changes. Qwen wrote the profiler, file-tree prototypes, Rust helper and regression test. We ran the benchmarks separately, supplied failures, adapted the Rust comparison and simplified the production patch. The films condense the sessions and add graphics and music. The raw recordings stay local because they include machine paths.

1. **Build** suggested a generated 5,000-file project. We changed the task to profiling actual checkouts. Linux had 86,667 files and 5,757 folders. Only 39 rows appeared at the root. The eager tree took 131.49 ms to construct. Filtering for `net` took 8.31 ms. These are seven-run Node 24 medians on tracked paths.
2. **Build** stopped descending into closed folders. Review and filtered results still need complete trees. The first pruned TypeScript prototype took 29.28 ms in the comparison below.
3. **Build** tried a standalone Rust helper. Qwen reported a four-path smoke test. Real Linux returned 1,212 entries instead of 39. **Request fix** sent that mismatch back to the task. The corrected root matched all 39 entries. Expanding `kernel` and `kernel/sched` matched all 221.
4. **Maintain** questioned the comparison. Both implementations started with a prepared path list. A separate forced `listWorkspaceFiles` run took 257 ms on Linux (median of nine). That cost is outside the tree timings. We edited the proposal to try skipping repeated closed prefixes before splitting each path and gave Rust the same opportunity.
5. **Build** added an Electron regression check. Clear a search, collapse the selected file’s folder, reopen it and verify the selection is still visible. The next direction was to speed up the first listing without losing files.

## Which change reached the app?

[Download tree sources, raw timings and replay instructions](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.8/Pi-Max-Tree-Lab.zip)

| Linux root, median ms                        | TypeScript | Resident Rust | New Rust process |
| -------------------------------------------- | ---------: | ------------: | ---------------: |
| First comparison after the fix               |     29.279 |         3.419 |            6.756 |
| Optimized prototypes in the film             |      1.764 |         0.321 |            4.751 |
| Simplified production function, separate run |      3.071 |         0.323 |            5.221 |

The first comparison used Git paths. The rematch used a sorted app listing. Each variant had two warmups and 15 samples, or nine launches for a fresh Rust process. We compiled with `rustc -O` (1.98.1). The resident helper holds paths in memory and accepts requests on stdin. The new process also starts and reads an existing file. Timings include returning paths to Node, rebuilding the JavaScript objects and sorting. We checked each tree against the old implementation with hidden children removed, outside the timer. The final run overlapped other testing, so compare implementations within a row.

The resident helper saved about 1.44 ms in the rematch. It would need its own lifecycle, invalidation and recovery. Starting it for each tree cost more than the TypeScript work. We kept a single optional expansion set and one prefix ending in a slash so closing `lib/` cannot hide `library/`. All 78 additional checks across varying path orders and folder states matched the reference.

## Packaged Electron results

| Project    | Renderer heap, MB |  Clear, ms | Exact search, ms | Broad search, ms |
| ---------- | ----------------: | ---------: | ---------------: | ---------------: |
| Linux 6.12 |     47.74 → 26.51 | 74.9 → 7.4 |        6.7 → 6.9 |      18.5 → 19.1 |
| CPython    |     13.59 → 12.69 |  9.2 → 9.3 |        4.6 → 7.1 |      14.9 → 14.4 |
| Pi-Max     |     12.25 → 12.07 | 5.7 → 10.4 |        6.1 → 7.1 |      14.9 → 15.1 |

Each cell shows Preview 7 → Preview 8. We alternated packaged builds in AB, BA, AB order with fresh profiles, background Electron windows and no recording during measurement. For each project and build, heap is the median of three renderer V8 used-heap samples after forced collection with Files open and folders closed. MB means one million bytes. This measures JavaScript memory in that renderer only.

We warmed up with an exact match and clear, then repeated exact, broad and clear nine times per launch. Times are pooled medians of 27 input-to-second-animation-frame intervals. This is a display timing proxy. A dry run with missing timestamps was discarded before comparison. The harness checks for finite timings, the expected matches and nested file opening. Linux returned 10,669 matches for `net`, with 100 files shown initially. Pasting `kernel/sched/core.c:42:7` opened the file. The test makes no claim about cursor placement.

The Pi-Max slowdown on clear prompted a repeat on both smaller projects, BA, AB, BA with 21 cycles per launch. Across 63 samples per build, CPython measured 9.1 → 8.8 ms and Pi-Max 9.7 → 9.5 ms. The small-project results are inconclusive. The strongest evidence is for clearing a search and retaining less heap in a large, collapsed tree. We did not establish a general improvement to app launch, installer size or model latency.

## The pivot to a Rust desktop

[Download both window prototypes, the driver and the samples](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.8/Pi-Max-Window-Lab.zip)

We started a second recorded Pi-Max project. Could a native window reopen the work and reach a Linux source file sooner? Pi-Max with Qwen drafted a Rust window. An early compile failed. The approved Maintain task hit the recording harness’s ten-minute timeout. The session log shows 51 shell calls and one file read, mostly looking up widget APIs, with no edits during that task. We finished the benchmark in a separate copy of the first draft, fixing the UI and adding a read-only preview. A small Electron app implemented the same exercise.

| Median across eight launches each      | Electron 37.10.3 | Rust with eframe 0.31.1 |
| -------------------------------------- | ---------------: | ----------------------: |
| Launch to ready signal                 |           387 ms |                  225 ms |
| Launch through two searches to preview |         435.5 ms |                  243 ms |
| Sum of resident sizes after preview    |        409.6 MiB |               126.4 MiB |
| Processes observed                     |                4 |                       1 |

Both windows loaded the same saved direction, five approved task texts and precomputed Git path list. They searched for `net`, displayed up to 100 matches, narrowed to one scheduler file and read its first 60 lines from disk. The driver checked counts, byte length and byte sum. We inspected captures of both windows separately. This is a task-text export, without full session restoration, a live provider, agent tools or diff review.

We warmed both programs once and repeated Rust, Electron, Electron, Rust four times with new processes and fresh Electron profiles. The timer starts before spawn. Electron reports after two animation frames and Rust on a subsequent UI update. Neither measures physical display time. We summed macOS `ps` RSS for each process tree 950 ms after preview. Shared pages can count multiple times. First launch is a separate question. A freshly rebuilt Rust executable took 639 ms to reach preview during the replay check, against 412 ms for Electron.

The next useful comparison is an approved task through the same provider, a streamed response, cancellation and a reviewed diff. Track first-use startup and steady memory separately. A second harness experiment should interrupt repeated lookups when the agent has gathered enough information and check whether it completes the task with fewer calls.
