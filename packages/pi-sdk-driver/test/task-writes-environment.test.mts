import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, realpath, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import {
  buildTaskShellPath,
  ensureMacMktempShimDir,
  requestsBulkCleanup,
  shellPolicy,
  withTaskWrites,
} from "../dist/task-writes.js";
import {
  installSessionToolConformance,
  wrapPosixCommandWithPipefail,
} from "../dist/write-conformance.js";

const exec = promisify(execFile);
const macOS = { skip: process.platform !== "darwin" && "macOS sandbox only" };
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

async function runWrappedTaskBash(workspace: string, command: string): Promise<string> {
  const session = mockSession();
  let rewritten = "";
  await withTaskWrites(session, workspace, async () => {
    const hook = session.agent.beforeToolCall as (
      context: unknown,
      signal: AbortSignal,
    ) => Promise<{ block?: boolean; reason?: string } | undefined>;
    const args: Record<string, unknown> = { command };
    const result = await hook({ args, toolCall: { name: "bash" } }, new AbortController().signal);
    assert.equal(result?.block, undefined, `unexpected block: ${result?.reason ?? ""}`);
    rewritten = String(args.command);
  });
  const { stdout } = await exec("/bin/sh", ["-c", rewritten], { cwd: workspace, timeout: 15_000 });
  return stdout;
}

await test(
  "task sandbox allows git init in a fresh non-git workspace and protects .git once initialized",
  macOS,
  async () => {
    const workspace = await realpath(await mkdtemp(join(tmpdir(), "pi-task-git-init-")));
    const initOut = await runWrappedTaskBash(
      workspace,
      "git init -q && test -d .git && echo INIT_OK",
    );
    assert.match(initOut, /INIT_OK/);
    assert.equal((await stat(join(workspace, ".git"))).isDirectory(), true);

    // Subsequent approved tasks in the now-initialized repo protect .git again.
    const mutateOut = await runWrappedTaskBash(
      workspace,
      "(touch .git/blocked-marker 2>/dev/null && echo WRITABLE) || echo PROTECTED",
    );
    assert.equal(mutateOut.trim(), "PROTECTED");
  },
);

await test(
  "task sandbox routes bare macOS mktemp calls into private task scratch",
  macOS,
  async () => {
    const workspace = await realpath(await mkdtemp(join(tmpdir(), "pi-task-mktemp-")));
    const stdout = await runWrappedTaskBash(
      workspace,
      [
        "d1=$(mktemp -d)",
        "f1=$(mktemp)",
        "d2=$(mktemp -d -t probe)",
        "d3=$(mktemp -d --)",
        "f2=$(mktemp ./local.XXXXXX)",
        'printf "TMPDIR=%s\\nD1=%s\\nF1=%s\\nD2=%s\\nD3=%s\\nF2=%s\\n" "$TMPDIR" "$d1" "$f1" "$d2" "$d3" "$f2"',
      ].join("\n"),
    );
    const values = Object.fromEntries(
      stdout
        .trim()
        .split("\n")
        .map((line) => {
          const idx = line.indexOf("=");
          return [line.slice(0, idx), line.slice(idx + 1)];
        }),
    );
    assert.ok(values.TMPDIR?.includes("/pi-task-"), `expected private scratch TMPDIR: ${stdout}`);
    for (const key of ["D1", "F1", "D2", "D3"] as const) {
      assert.ok(
        values[key]?.startsWith(`${values.TMPDIR}/`),
        `expected ${key} (${values[key]}) inside ${values.TMPDIR}`,
      );
    }
    assert.ok(values.F2?.startsWith("./local."), `expected relative template in cwd: ${values.F2}`);
  },
);

await test(
  "task sandbox exposes workspace node_modules/.bin without shadowing system PATH",
  macOS,
  async () => {
    const workspace = await realpath(await mkdtemp(join(tmpdir(), "pi-task-local-bin-")));
    const localBin = join(workspace, "node_modules", ".bin");
    await mkdir(localBin, { recursive: true });
    const localTool = join(localBin, "pi-local-demo-cli");
    await writeFile(localTool, "#!/bin/sh\necho LOCAL_CLI_OK\n", { mode: 0o755 });
    await chmod(localTool, 0o755);
    // A shadowing binary with the same name as a system tool must NOT win over /bin or /usr/bin.
    const fakeTrue = join(localBin, "true");
    await writeFile(fakeTrue, "#!/bin/sh\necho SHADOWED\nexit 1\n", { mode: 0o755 });
    await chmod(fakeTrue, 0o755);

    const stdout = await runWrappedTaskBash(
      workspace,
      "pi-local-demo-cli && true && echo SYSTEM_WIN",
    );
    assert.match(stdout, /LOCAL_CLI_OK/);
    assert.match(stdout, /SYSTEM_WIN/);
    assert.doesNotMatch(stdout, /SHADOWED/);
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
  assert.ok(shellPolicy(new Set(), { protectGitMetadata: false }).join("\n").indexOf("[.]git") < 0);
  assert.ok(shellPolicy(new Set(), { protectGitMetadata: true }).join("\n").includes("[.]git"));
});

await test(
  "ensureMacMktempShimDir creates an executable read-only shim script",
  macOS,
  async () => {
    const dir = await ensureMacMktempShimDir();
    const info = await stat(join(dir, "mktemp"));
    assert.equal(info.isFile(), true);
    assert.notEqual(info.mode & 0o111, 0);
  },
);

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
