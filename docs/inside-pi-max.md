# Pi-Max builds Pi-Max

[Watch the 90-second film](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.6/Pi-Max-Inside.mp4)
· [Silent loop](./images/pi-max-inside.webp)
· [Vertical cut](https://github.com/MaxHastings/pi-max/releases/download/pi-max-v1.0.2-preview.6/Pi-Max-Short.mp4)

We ran Pi-Max in Electron with a live Qwen model and an isolated copy of
[the Pi-Max source](https://github.com/MaxHastings/pi-max/tree/5a7cf0e1bec08028ecc7cfa43cb538f44ca3ae44).
The direction stayed the same for four builds and a maintenance pass.

> Make the Files panel fast to search by path or filename in huge projects like Linux.

The edit combines screen recordings, screenshots and explanatory graphics. Playwright
operated the desktop controls. We chose the tasks, rewrote proposals, rebuilt the
prototype and tested it in separate Electron windows against a local Linux 6.12
checkout. Preview 7 ships the reviewed file search changes. The film ends on a
proposed next step, jumping directly to a line. The timings below are from the prototype.

## What happened between cuts

1. **Build.** Pi suggested fuzzy matching. We started with two terms in any order.
   The tests passed, but even the exact path `kernel/sched/core.c` returned nothing.
2. **Build.** Pi-Max stopped at 20,000 paths. The file was number 71,976 in the
   sorted list of 86,667. We raised the Git limit to 100,000 and kept the directory
   walk limit. Eight tests failed because the task shell blocked Git setup. Outside
   that shell, the two focused suites passed all 16 tests.
3. **Build.** Show the match count. Open a file on Enter only when one match remains.
   Searching for `net` revealed a cost we could now see and measure.
4. **Maintain.** Pi traced the slowdown to rendering every match in an expanded
   tree. It suggested a flat list. We kept the folders, showed 100 files initially
   and added **Show more**.
5. **Request fix.** Unit tests passed. Clearing the filter in Electron still hid
   86,567 files. We attached the failure to the change. After the repair, clearing
   restored the full tree. Show more expanded 100 rows to 200, and changing the
   query reset the limit.
6. **Build.** Paste `kernel/sched/core.c:42:7` and press Enter to open the file.
   Another fix made literal names such as `src/log:42` take precedence. The final
   prototype passed 21 focused tests, the Electron checks and `pnpm check`.
7. **New direction.** Take me to the exact line. We left that proposal open.

## What the timings mean

We warmed the file list, then alternated the exact scheduler path and `net` seven
times per build. We measured from the filter input event to the second
`requestAnimationFrame` callback in a 1360 × 840 Electron window. The table shows
only the `net` samples, rounded to milliseconds.

| Prototype stage                        | Matches | Initial file rows | Seven runs (ms)                   | Median |
| -------------------------------------- | ------: | ----------------: | --------------------------------- | -----: |
| After Build 3                          |  10,669 |            10,669 | 839, 819, 726, 839, 714, 836, 705 | 819 ms |
| After Maintain and the browsing fix    |  10,669 |               100 | 21, 20, 22, 20, 20, 21, 21        |  21 ms |
| After Build 4 and the literal-name fix |  10,669 |               100 | 19, 19, 20, 19, 19, 19, 19        |  19 ms |

The film compares the first two rows to isolate the maintenance work. This is a
local estimate of renderer responsiveness for one query. It excludes startup,
indexing, the time to reveal more results and model response time. The new Git
limit still excludes paths in larger checkouts. The results describe this prototype
on one Mac and do not predict performance in the downloadable preview.
