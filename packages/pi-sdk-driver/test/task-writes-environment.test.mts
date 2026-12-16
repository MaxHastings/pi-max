import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, realpath, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { buildTaskShellPath, requestsBulkCleanup, withTaskWrites } from "../dist/task-writes.js";
import {
  installSessionToolConformance,
  wrapPosixCommandWithPipefail,
} from "../dist/write-conformance.js";

const exec = promisify(execFile);
const posix = { skip: process.platform === "win32" && "POSIX shell only" };

function mockSession(): AgentSession {
  const agent: Record<string, unknown> = {};
  return {
    agent,
    settingsManager: {
      getShellPath: () => "/bin/sh",
    },
    getAllTools: () => [
      { name: "read", sourceInfo: { path: "builtin:read" } },
      { name: "edit", sourceInfo: { path: "builtin:edit" } },
      { name: "write", sourceInfo: { path: "builtin:write" } },
      { name: "bash", sourceInfo: { path: "builtin:bash" } },
    ],
    getActiveToolNames: () => ["read", "edit", "write", "bash"],
    setActiveToolsByName: () => undefined,
  } as unknown as AgentSession;
}

await test(
  "approved tasks allow normal shell work, file deletion, and writes inside the workspace while blocking .git and outside paths",
  posix,
  async () => {
    const workspace = await realpath(await mkdtemp(join(tmpdir(), "pi-task-freedom-")));
    await writeFile(join(workspace, "obsolete.rs"), "pub struct Old;\n");
    const session = mockSession();
    installSessionToolConformance(session, workspace);

    await withTaskWrites(session, workspace, async () => {
      const hook = session.agent.beforeToolCall as (
        context: unknown,
        signal: AbortSignal,
      ) => Promise<{ block?: boolean; reason?: string } | undefined>;

      // Direct writes inside the checkout succeed, even for existing untracked files.
      const localWrite = await hook(
        { args: { path: "obsolete.rs", content: "pub struct New;" }, toolCall: { name: "write" } },
        new AbortController().signal,
      );
      assert.equal(localWrite?.block, undefined);

      // Direct writes outside the checkout or into .git stay blocked.
      const outsideWrite = await hook(
        { args: { path: "../outside.txt", content: "bad" }, toolCall: { name: "write" } },
        new AbortController().signal,
      );
      assert.equal(outsideWrite?.block, true);

      const gitWrite = await hook(
        { args: { path: ".git/config", content: "bad" }, toolCall: { name: "write" } },
        new AbortController().signal,
      );
      assert.equal(gitWrite?.block, true);

      // Shell commands run directly without sandbox-exec and can git init, rm files, and run mktemp.
      const bashArgs: Record<string, unknown> = {
        command: 'git init -q && rm obsolete.rs && d=$(mktemp -d) && test -d "$d" && echo OK',
      };
      const bashResult = await hook(
        { args: bashArgs, toolCall: { name: "bash" } },
        new AbortController().signal,
      );
      assert.equal(bashResult?.block, undefined);
      assert.doesNotMatch(String(bashArgs.command), /sandbox-exec/);
      const { stdout } = await exec("/bin/bash", ["-c", String(bashArgs.command)], {
        cwd: workspace,
        timeout: 15_000,
      });
      assert.match(stdout, /OK/);
      assert.equal((await stat(join(workspace, ".git"))).isDirectory(), true);
      await assert.rejects(stat(join(workspace, "obsolete.rs")));
    });
  },
);

await test(
  "session tool conformance normalizes write content and appends local node_modules/.bin",
  posix,
  async () => {
    const workspace = await realpath(await mkdtemp(join(tmpdir(), "pi-session-conform-")));
    await writeFile(join(workspace, "Cargo.toml"), '[package]\nname = "demo"\n', "utf8");
    const localBin = join(workspace, "node_modules", ".bin");
    await mkdir(localBin, { recursive: true });
    const cli = join(localBin, "pi-chat-local-cli");
    await writeFile(cli, "#!/bin/sh\necho CHAT_CLI_OK\n", { mode: 0o755 });
    await chmod(cli, 0o755);

    const session = mockSession();
    installSessionToolConformance(session, workspace);
    // Idempotent on rebind.
    installSessionToolConformance(session, workspace);

    const hook = session.agent.beforeToolCall as (
      context: unknown,
      signal: AbortSignal,
    ) => Promise<{ block?: boolean; reason?: string } | undefined>;

    const writeArgs: Record<string, unknown> = {
      path: "src/main.rs",
      content: 'fn main() {\n    println!("ok");\n}',
    };
    await hook({ args: writeArgs, toolCall: { name: "write" } }, new AbortController().signal);
    assert.equal(writeArgs.content, 'fn main() {\n    println!("ok");\n}\n');

    const bashArgs: Record<string, unknown> = { command: "pi-chat-local-cli" };
    await hook({ args: bashArgs, toolCall: { name: "bash" } }, new AbortController().signal);
    const { stdout } = await exec("/bin/sh", ["-c", String(bashArgs.command)], {
      cwd: workspace,
      timeout: 10_000,
    });
    assert.equal(stdout.trim(), "CHAT_CLI_OK");
  },
);

await test("buildTaskShellPath preserves prepend > current > append priority and deduplicates", () => {
  assert.equal(
    buildTaskShellPath("/usr/bin:/bin:/usr/bin", {
      prepend: ["/shim"],
      append: ["/proj/node_modules/.bin", "/usr/bin"],
    }),
    "/shim:/usr/bin:/bin:/proj/node_modules/.bin",
  );
});

await test(
  "wrapPosixCommandWithPipefail propagates piped failures while tolerating pure SIGPIPE",
  posix,
  async () => {
    const runBash = async (command: string) => {
      try {
        const { stdout } = await exec("/bin/bash", ["-c", wrapPosixCommandWithPipefail(command)], {
          timeout: 10_000,
        });
        return { code: 0, stdout };
      } catch (error) {
        const e = error as { code?: number; stdout?: string };
        return { code: typeof e.code === "number" ? e.code : 1, stdout: e.stdout ?? "" };
      }
    };

    // Real failure masked by `| tail` must fail with original exit code and halt `&&`.
    const pipedFail = await runBash("(exit 101) | tail -5 && echo SHOULD_NOT_RUN");
    assert.equal(pipedFail.code, 101);
    assert.doesNotMatch(pipedFail.stdout, /SHOULD_NOT_RUN/);

    // Real upstream error piped to `head` must still fail.
    const errorToHead = await runBash("cat /nonexistent_pi_pipefail_xyz 2>/dev/null | head -n 2");
    assert.equal(errorToHead.code, 1);

    // Pure SIGPIPE from `| head` when `head` succeeds must exit 0.
    const sigpipeHead = await runBash("yes | head -n 2 >/dev/null");
    assert.equal(sigpipeHead.code, 0);

    // Direct exit 141 (non-pipeline) and downstream 141 must remain 141.
    assert.equal((await runBash("(exit 141)")).code, 141);
    assert.equal((await runBash("yes | (exit 141)")).code, 141);

    // Wrapping must never defeat bulk-cleanup detection.
    assert.equal(
      requestsBulkCleanup(wrapPosixCommandWithPipefail("cargo clean && cargo test")),
      true,
    );
    assert.equal(requestsBulkCleanup(wrapPosixCommandWithPipefail("cargo test | tail -20")), false);
  },
);
