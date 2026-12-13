import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { withTaskWrites } from "../dist/task-writes.js";

interface ToolCall {
  readonly name: string;
  readonly args: Record<string, unknown>;
}

type HookResult = { block?: boolean; reason?: string } | undefined;

// Inert fixture: a private temp directory holding files this test owns. Nothing
// here reaches a model, a shell or a real checkout, and nothing is deleted.
async function fixture(): Promise<{
  session: AgentSession;
  workspace: string;
  activeTools: () => readonly string[];
}> {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), "pi-files-mode-")));
  await writeFile(join(workspace, "selected.md"), "# Selected\n", "utf8");
  await writeFile(join(workspace, "other.md"), "# Other\n", "utf8");

  const registered = [
    { name: "read", sourceInfo: { path: "builtin:read" } },
    { name: "edit", sourceInfo: { path: "builtin:edit" } },
    { name: "write", sourceInfo: { path: "builtin:write" } },
    { name: "bash", sourceInfo: { path: "builtin:bash" } },
  ];
  let active = registered.map((tool) => tool.name);
  const agent: Record<string, unknown> = {};
  const session = {
    agent,
    getAllTools: () => registered,
    getActiveToolNames: () => active,
    setActiveToolsByName: (names: readonly string[]) => {
      active = [...names];
    },
  } as unknown as AgentSession;
  return { session, workspace, activeTools: () => active };
}

// Drives one tool call through the hook the driver installs; no session run.
async function runToolCall(
  session: AgentSession,
  workspace: string,
  files: readonly string[],
  call: ToolCall,
): Promise<{
  result: HookResult;
  args: Record<string, unknown> | undefined;
  during: readonly string[];
  restored: unknown;
}> {
  const state: {
    result?: HookResult;
    args?: Record<string, unknown>;
    during?: readonly string[];
  } = {};
  await withTaskWrites(
    session,
    workspace,
    async () => {
      const hook = session.agent.beforeToolCall as unknown as (
        context: unknown,
        signal: AbortSignal,
      ) => Promise<HookResult>;
      state.during = session.getActiveToolNames();
      state.result = await hook(
        { args: call.args, toolCall: { name: call.name } },
        new AbortController().signal,
      );
      state.args = call.args;
    },
    { files },
  );
  // The task ends: the session is left exactly as the caller handed it over.
  return {
    result: state.result,
    args: state.args,
    during: state.during ?? [],
    restored: session.agent.beforeToolCall,
  };
}

await test("file-scoped tasks offer only the built-in reader and editor", async () => {
  const { session, workspace, activeTools } = await fixture();
  const { during, restored } = await runToolCall(session, workspace, ["selected.md"], {
    name: "read",
    args: { path: "selected.md" },
  });
  assert.deepEqual(during, ["read", "edit"], "no shell, writer or other tool is offered");
  assert.deepEqual(
    activeTools(),
    ["read", "edit", "write", "bash"],
    "ordinary work keeps its loadout after the task",
  );
  assert.equal(restored, undefined, "the session hook is removed after the task");
});

await test("file-scoped tasks block a shell call and leave the command untouched", async () => {
  const { session, workspace } = await fixture();
  const { result, args } = await runToolCall(session, workspace, ["selected.md"], {
    name: "bash",
    args: { command: "cargo test" },
  });
  assert.equal(result?.block, true, "bash must be blocked in files mode");
  assert.match(result?.reason ?? "", /no shell/i);
  assert.deepEqual(args, { command: "cargo test" }, "the command is never rewritten");
});

await test("file-scoped tasks block reads of files outside the selection", async () => {
  const { session, workspace } = await fixture();
  for (const path of ["other.md", "link.md", "@/etc/hosts", "file:///tmp/pi-files-mode.txt"]) {
    const { result } = await runToolCall(session, workspace, ["selected.md"], {
      name: "read",
      args: { path },
    });
    assert.equal(result?.block, true, `read of ${path} must be blocked`);
    assert.match(result?.reason ?? "", /selected/i);
  }
});

await test("file-scoped tasks allow reading a selected file", async () => {
  const { session, workspace } = await fixture();
  const { result } = await runToolCall(session, workspace, ["selected.md"], {
    name: "read",
    args: { path: "selected.md" },
  });
  assert.equal(result?.block, undefined, "a selected file stays readable");
});

await test("file-scoped tasks block an edit outside the selected files", async () => {
  const { session, workspace } = await fixture();
  for (const path of ["other.md", "link.md"]) {
    const { result } = await runToolCall(session, workspace, ["selected.md"], {
      name: "edit",
      args: { path, oldText: "# Other", newText: "# Changed" },
    });
    assert.equal(result?.block, true, `edit of ${path} must be blocked`);
    assert.match(result?.reason ?? "", /not one you selected/i);
  }
});

await test("file-scoped tasks allow a focused edit on a selected file", async () => {
  const { session, workspace } = await fixture();
  const { result } = await runToolCall(session, workspace, ["selected.md"], {
    name: "edit",
    args: { path: "selected.md", oldText: "# Selected", newText: "# Selected\nDone" },
  });
  assert.equal(result?.block, undefined, "an in-list edit must pass");
});

await test("file-scoped tasks reject whole-file replacement and linked selections", async () => {
  const { session, workspace } = await fixture();
  const written = await runToolCall(session, workspace, ["selected.md"], {
    name: "write",
    args: { path: "selected.md", content: "# Selected\nDone" },
  });
  assert.equal(written.result?.block, true, "write must be blocked in files mode");

  // Selecting a link would grant the file it points at, not the selection.
  if (process.platform !== "win32") {
    await symlink("other.md", join(workspace, "link.md"));
    await symlink(".", join(workspace, "alias"));
  }
  for (const path of [
    "link.md",
    "alias/selected.md",
    "../selected.md",
    ".git/config",
    "absent",
    ".",
  ]) {
    await assert.rejects(
      withTaskWrites(session, workspace, async () => assert.fail("invalid scope ran"), {
        files: ["selected.md", path],
      }),
      /regular project files/,
    );
  }
});

await test("a scoped task never enables an inactive editor and restores tools after failure", async () => {
  const { session, workspace, activeTools } = await fixture();
  session.setActiveToolsByName(["read", "bash"]);
  await assert.rejects(
    withTaskWrites(
      session,
      workspace,
      async () => {
        assert.deepEqual(activeTools(), ["read"]);
        throw new Error("cancel");
      },
      { files: ["selected.md"] },
    ),
    /cancel/,
  );
  assert.deepEqual(activeTools(), ["read", "bash"]);
});
