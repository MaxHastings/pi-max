import assert from "node:assert/strict";
import test from "node:test";
import { requestsBulkCleanup } from "../dist/task-writes.js";

// Strings only. Never dispatch the destructive examples to a shell.
await test("approved tasks reject direct cleanup anywhere in a command chain", () => {
  for (const command of [
    "cd /project && cargo clean -p pi-max --offline && cargo test --offline --features macos-review --test quoted_line_check 2>&1 | tail -12",
    "cargo +stable clean",
    "git status; git clean -fdx",
    "git -C other clean -df",
    "make clean && make",
    "echo start\n/bin/rm -fr build",
    "env CI=1 rm --recursive build",
    "rm -rf /tmp",
    "rm -rf /tmp/*",
    "rm -rf /tmp/foo/../bar",
    '"/path with spaces/cargo" clean',
  ]) {
    assert.equal(requestsBulkCleanup(command), true, command);
  }
});

await test("ordinary builds, searches and edits don't need cleanup", () => {
  for (const command of [
    "cd /project && cargo test --offline --test quoted_line_check 2>&1 | tail -12",
    "cargo build && git diff --check",
    "cargo test clean",
    "git grep 'cargo clean && git clean' -- docs",
    "rg 'rm -rf' README.md",
    "printf 'ok' > local.txt",
    "rm -rf /tmp/turn-timing && mkdir -p /tmp/turn-timing",
    "rm -- -rf",
  ]) {
    assert.equal(requestsBulkCleanup(command), false, command);
  }
});
