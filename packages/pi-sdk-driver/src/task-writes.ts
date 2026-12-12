import { lstat, mkdtemp, realpath, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { getShellConfig, type AgentSession } from "@earendil-works/pi-coding-agent";

// Pi resolves these spellings specially. Do not check a different path from the one Pi opens.
export function isPathAlias(path: string): boolean {
  return (
    /^(?:@|~|file:)|[\u00A0\u2000-\u200A\u202F\u205F\u3000]/i.test(path) ||
    (process.platform === "win32" && /^\/(?:mnt\/|cygdrive\/)?[a-z](?:\/|$)/i.test(path))
  );
}

export function insideWorkspace(root: string, target: string): boolean {
  const path = relative(root, target);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

// For a new file check the deepest existing ancestor. A dangling link is an
// existing entry whose realpath fails, never a missing directory to skip.
async function allowFile(root: string, workspace: string, path: string): Promise<boolean> {
  if (isPathAlias(path)) return false;
  let entry = resolve(workspace, path);
  while (true) {
    try {
      await lstat(entry);
      break;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
      const parent = dirname(entry);
      if (parent === entry) return false;
      entry = parent;
    }
  }
  const target = await realpath(entry).catch(() => undefined);
  if (!target || !insideWorkspace(root, target)) return false;
  const info = await stat(entry);
  return info.isDirectory() || (info.isFile() && info.nlink === 1);
}

const profile = `(version 1)
(allow default)
(deny file-write*)
(allow file-write* (subpath (param "ROOT")) (subpath (param "TEMP")) (literal "/dev/null"))`;

function quote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

// Keep Pi's shell process handling, output streaming, timeouts and cancellation.
// Only the validated execution arguments change. The transcript keeps the original command.
export async function withTaskWrites(
  session: AgentSession,
  workspace: string,
  prompt: () => Promise<void>,
): Promise<void> {
  const root = await realpath(workspace);
  const previous = session.agent.beforeToolCall;
  let scratch: Promise<string> | undefined;
  session.agent.beforeToolCall = async (context, signal) => {
    const result = await previous?.(context, signal);
    if (result?.block) return result;
    const {
      args,
      toolCall: { name },
    } = context;
    if (!args || typeof args !== "object") return result;
    if (name === "write" || name === "edit") {
      if (
        !("path" in args) ||
        typeof args.path !== "string" ||
        !(await allowFile(root, workspace, args.path))
      ) {
        return {
          block: true,
          reason:
            "Task writes require a regular file inside the current checkout. Use a project-relative path.",
        };
      }
    }
    if (name === "bash" && process.platform === "darwin") {
      if (!("command" in args) || typeof args.command !== "string")
        return { block: true, reason: "Expected a shell command." };
      scratch ??= mkdtemp(join(tmpdir(), "pi-task-")).then((path) => realpath(path));
      const temp = await scratch;
      const shell = getShellConfig(session.settingsManager.getShellPath());
      args.command =
        "exec " +
        [
          "/usr/bin/sandbox-exec",
          "-D",
          "ROOT=" + root,
          "-D",
          "TEMP=" + temp,
          "-p",
          profile,
          "/usr/bin/env",
          "TMPDIR=" + temp,
          "TMP=" + temp,
          "TEMP=" + temp,
          shell.shell,
          ...shell.args,
          args.command,
        ]
          .map(quote)
          .join(" ");
    }
    return result;
  };
  try {
    await prompt();
  } finally {
    if (previous) session.agent.beforeToolCall = previous;
    else delete session.agent.beforeToolCall;
  }
}
