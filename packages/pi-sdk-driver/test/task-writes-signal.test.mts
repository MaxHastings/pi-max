import test from "node:test";
import { execFile, spawn } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { shellPolicy } from "../dist/task-writes.js";

const exec = promisify(execFile);

// macOS sandbox profiles only; the rule is enforced by sandbox-exec.
const macOS = { skip: process.platform !== "darwin" && "macOS sandbox only" };

// Mirrors the driver's sandboxed invocation. Every proof is a marker on the
// sandboxed shell's stdout, never localized stderr text.
async function runSandboxed(script: string): Promise<string> {
  const temp = await mkdtemp(join(tmpdir(), "pi-task-signal-"));
  const { stdout } = await exec(
    "/usr/bin/sandbox-exec",
    [
      "-D",
      "ROOT=" + resolve(process.cwd()),
      "-D",
      "TEMP=" + temp,
      ...shellPolicy(undefined),
      "/usr/bin/env",
      "GIT_OPTIONAL_LOCKS=0",
      "TMPDIR=" + temp,
      "TMP=" + temp,
      "TEMP=" + temp,
      "/bin/sh",
      "-c",
      script,
    ],
    // Shorter than the fixture lifetime below, so a failed kill -0 against a
    // provably alive pid can only be a denial, never a missing pid.
    { timeout: 8000 },
  );
  return stdout;
}

await test("task shell sandbox denies kill -0 on an unrelated private pid", macOS, async () => {
  // Private fixture owned by this test. It is never detached and exits on its
  // own; only zero-signal permission checks ever touch it.
  const fixture = spawn("/bin/sleep", ["10"], { stdio: "ignore" });
  const pid = fixture.pid;
  assert.ok(pid && pid > 0, "fixture pid must exist");
  process.kill(pid, 0); // signal 0 only: fixture is alive and reachable from outside

  let stdout = "";
  try {
    stdout = await runSandboxed("kill -0 " + pid + " && echo ALLOWED || echo DENIED");
  } catch (error) {
    const e = error as { code?: number | null; stderr?: string };
    assert.fail(`sandboxed shell must run; exit code ${e.code ?? "unknown"}: ${e.stderr ?? ""}`);
  }
  // The fixture is provably alive, so DENIED can only be a permission denial.
  assert.equal(
    stdout.trim(),
    "DENIED",
    `expected kill -0 denial for pid ${pid}, got: ${JSON.stringify(stdout)}`,
  );
  // The fixture survived the check untouched; signal 0 still succeeds from outside.
  process.kill(pid, 0);
  // Reap the fixture by waiting for its natural exit; nothing is left running.
  if (fixture.exitCode === null) {
    await new Promise<void>((done) => fixture.once("close", () => done()));
  }
});

await test("task shell sandbox allows kill -0 on self and a direct child", macOS, async () => {
  // The child is spawned and reaped inside the sandbox: nothing is detached and
  // only signal 0 is ever sent.
  const stdout = await runSandboxed(
    [
      "kill -0 $$ && echo SELF_OK || echo SELF_DENIED",
      "/bin/sleep 1 & child=$!",
      "kill -0 $child && echo CHILD_OK || echo CHILD_DENIED",
      "wait $child",
    ].join("\n"),
  );
  assert.match(
    stdout,
    /SELF_OK/,
    `kill -0 on self must be allowed, got: ${JSON.stringify(stdout)}`,
  );
  assert.match(
    stdout,
    /CHILD_OK/,
    `kill -0 on a direct child must be allowed, got: ${JSON.stringify(stdout)}`,
  );
});
