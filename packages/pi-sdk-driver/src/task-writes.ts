import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, chmod, lstat, mkdtemp, realpath, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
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

// Treat dangling links as existing entries so a failed realpath blocks the write.
async function hasEntry(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

async function fileTarget(
  root: string,
  workspace: string,
  path: string,
): Promise<string | undefined> {
  if (isPathAlias(path)) return;
  const file = resolve(workspace, path);
  let entry = file;
  while (!(await hasEntry(entry))) {
    const parent = dirname(entry);
    if (parent === entry) return;
    entry = parent;
  }
  const target = await realpath(entry).catch(() => undefined);
  if (!target || !insideWorkspace(root, target)) return;
  const info = await stat(entry);
  if (!info.isDirectory() && (!info.isFile() || info.nlink !== 1)) return;
  return resolve(target, relative(entry, file));
}

interface WorkspaceGitInventory {
  readonly inRepo: boolean;
  readonly changes: Set<string>;
}

// Capture once per approval. Rechecking after each tool would count the task's
// own output as pre-existing work. Porcelain paths are relative to the repo.
async function inspectWorkspaceGit(root: string): Promise<WorkspaceGitInventory> {
  let repo = root;
  while (!(await hasEntry(join(repo, ".git")))) {
    if (dirname(repo) === repo) return { inRepo: false, changes: new Set() };
    repo = dirname(repo);
  }
  // A parent Git process can point status at another checkout or index.
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  const { stdout } = await promisify(execFile)(
    "git",
    [
      "--no-optional-locks",
      "-c",
      "core.fsmonitor=false",
      "status",
      "--porcelain=v1",
      "-z",
      "--no-renames",
      "--untracked-files=all",
      "--",
      ".",
    ],
    { cwd: root, timeout: 10000, env },
  );
  const paths = new Set<string>();
  for (const record of stdout.split("\0")) {
    if (record) paths.add(resolve(repo, record.slice(3)));
  }
  return { inRepo: true, changes: paths };
}

export interface ShellPolicyOptions {
  /**
   * Protect existing `.git` metadata from shell writes. Defaults to `true`.
   * Set to `false` only when the workspace is not inside any existing Git
   * repository so `git init` can initialize a fresh project.
   */
  readonly protectGitMetadata?: boolean;
}

export function shellPolicy(
  changes: Set<string> | undefined,
  options?: ShellPolicyOptions,
): string[] {
  // Bound both the command line and the compiled sandbox. If the inventory
  // failed or is too large, keep shell reads and scratch writes available.
  const protectGit = options?.protectGitMetadata ?? true;
  const paths = changes && changes.size <= 256 ? [...changes] : undefined;
  const writable = paths && Buffer.byteLength(paths.join("\0")) <= 32768 ? paths : undefined;
  const params = writable?.flatMap((path, i) => ["-D", "FILE" + i + "=" + path]) ?? [];
  const rules = writable?.map((_, i) => `(subpath (param "FILE${i}"))`).join(" ") ?? "";
  const denyClauses = [protectGit ? '(regex #"/[.]git(/|$)")' : "", rules]
    .filter(Boolean)
    .join(" ");
  // Task scripts can supervise their own children. Signals stay inside the
  // task's own process (self and children) so unrelated processes are protected
  // at the OS level. Both spellings are the ones Apple's system profiles use.
  const profile = `(version 1)
(allow default)
(deny file-write*)
(allow file-write* (subpath (param "TEMP")) (literal "/dev/null"))
${writable ? '(allow file-write* (subpath (param "ROOT")))' : ""}
${denyClauses ? `(deny file-write* ${denyClauses})` : ""}
(deny signal)
(allow signal (target self))
(allow signal (target children))`;
  return [...params, "-p", profile];
}

// macOS /usr/bin/mktemp prefers _CS_DARWIN_USER_TEMP_DIR over TMPDIR when no
// -p/--tmpdir or positional template is passed, which fails inside sandbox-exec's
// private scratch directory. Route bare invocations into $TMPDIR while leaving
// explicit templates and -p/--tmpdir untouched.
const MACOS_MKTEMP_SHIM = `#!/bin/sh
has_dir=0
expect_val=0
after_dd=0
for arg in "$@"; do
  if [ "$after_dd" = 1 ]; then
    has_dir=1
    break
  fi
  if [ "$expect_val" = 1 ]; then
    expect_val=0
    continue
  fi
  case "$arg" in
    -p|--tmpdir) has_dir=1; expect_val=1 ;;
    -p*|--tmpdir=*) has_dir=1 ;;
    -t|-*[a-zA-Z]t) expect_val=1 ;;
    --) after_dd=1 ;;
    -*) ;;
    *) has_dir=1 ;;
  esac
done
if [ "$has_dir" = 0 ] && [ -n "\${TMPDIR:-}" ]; then
  exec /usr/bin/mktemp -p "$TMPDIR" "$@"
fi
exec /usr/bin/mktemp "$@"
`;

let macMktempShimDirPromise: Promise<string> | undefined;

export function ensureMacMktempShimDir(): Promise<string> {
  macMktempShimDirPromise ??= (async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "pi-task-bin-")));
    const shimPath = join(dir, "mktemp");
    await writeFile(shimPath, MACOS_MKTEMP_SHIM, { mode: 0o555 });
    await chmod(shimPath, 0o555);
    return dir;
  })().catch((error) => {
    macMktempShimDirPromise = undefined;
    throw error;
  });
  return macMktempShimDirPromise;
}

export async function workspaceLocalBinDir(root: string): Promise<string | undefined> {
  const localBin = join(root, "node_modules", ".bin");
  try {
    await access(localBin, constants.F_OK);
    return localBin;
  } catch {
    return undefined;
  }
}

export function buildTaskShellPath(
  currentPath: string,
  options: { readonly prepend?: readonly string[]; readonly append?: readonly string[] },
): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  const add = (value: string | undefined) => {
    if (!value) return;
    for (const segment of value.split(delimiter)) {
      if (!segment || seen.has(segment)) continue;
      seen.add(segment);
      parts.push(segment);
    }
  };
  for (const dir of options.prepend ?? []) add(dir);
  add(currentPath);
  for (const dir of options.append ?? []) add(dir);
  return parts.join(delimiter);
}

function quote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

// Catch direct cleanup requests before dispatching any part of a command chain.
// This is an accident guard, not a shell interpreter: scripts, expansions and
// indirect invocations can still remove files within the OS write boundary.
export function requestsBulkCleanup(command: string): boolean {
  const words: string[] = [];
  function cleanup(): boolean {
    let index = 0;
    while (/^(?:\w+=|(?:env|command|exec|sudo)$)/.test(words[index] ?? "")) index++;
    const program = words[index]?.split("/").pop();
    const args = words.slice(index + 1);
    if (program === "rm") {
      for (const arg of args) {
        if (arg === "--") break;
        if (/^(?:--recursive|-[a-zA-Z]*[rR][a-zA-Z]*)$/.test(arg)) return true;
      }
    }
    if (program === "make" || program === "gmake") return args.includes("clean");
    if (program !== "cargo" && program !== "git") return false;
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]!;
      if (arg === "-C" || (program === "git" && arg === "-c")) i++;
      else if (!arg.startsWith("-") && !arg.startsWith("+")) return arg === "clean";
    }
    return false;
  }
  // Keep quoted arguments together so searches for cleanup examples stay usable.
  const tokens = /'[^']*'|"(?:\\.|[^"\\])*"|[;&|()\n]|[^\s;&|()'"]+/g;
  for (const [token] of command.replaceAll("\\\n", "").matchAll(tokens)) {
    if (/^[;&|()\n]$/.test(token)) {
      if (cleanup()) return true;
      words.length = 0;
    } else {
      words.push(/^['"]/.test(token) ? token.slice(1, -1) : token);
    }
  }
  return cleanup();
}

// Only existing project-relative names can be selected. Check every component
// without following links, both before approval runs and again at tool dispatch.
async function selectedFile(root: string, path: string): Promise<boolean> {
  if (
    !path ||
    isAbsolute(path) ||
    isPathAlias(path) ||
    /[\\:]/.test(path) ||
    Array.from(path).some((char) => char.charCodeAt(0) < 32)
  )
    return false;
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git"))
    return false;
  let entry = root;
  for (const [index, part] of parts.entries()) {
    entry = join(entry, part);
    const info = await lstat(entry).catch(() => undefined);
    if (!info || info.isSymbolicLink()) return false;
    if (index === parts.length - 1) return info.isFile() && info.nlink === 1;
    if (!info.isDirectory()) return false;
  }
  return false;
}

const FILES_TOOLS = ["read", "edit"];

// Built-ins only: an extension shadowing "read" or "edit" is not what was granted.
function fileTools(session: AgentSession, active: readonly string[]): string[] {
  const registered = new Map(
    session.getAllTools().map((tool) => [tool.name, tool.sourceInfo.path]),
  );
  return FILES_TOOLS.filter(
    (name) => active.includes(name) && registered.get(name) === `builtin:${name}`,
  );
}

// Keep Pi's shell process handling, output streaming, timeouts and cancellation.
// Only the validated execution arguments change. The transcript keeps the original command.
export async function withTaskWrites(
  session: AgentSession,
  workspace: string,
  prompt: (normalTools?: string[]) => Promise<void>,
  scope?: { readonly files: readonly string[] },
): Promise<void> {
  const root = await realpath(workspace);
  const allowed = scope && new Set(scope.files);
  if (allowed) {
    if (!allowed.size) throw new Error("Select at least one file for this task.");
    for (const path of allowed) {
      if (!(await selectedFile(root, path))) {
        throw new Error(
          "Select existing regular project files only. Check the paths and avoid links or Git metadata.",
        );
      }
    }
  }
  const previousTools = allowed ? session.getActiveToolNames() : undefined;
  const taskTools = previousTools && fileTools(session, previousTools);
  const gitInventory = allowed ? undefined : await inspectWorkspaceGit(root).catch(() => undefined);
  const changes = gitInventory?.changes;
  const protectGitMetadata = gitInventory ? gitInventory.inRepo : true;
  const policy = shellPolicy(changes, { protectGitMetadata });
  const localBin = allowed ? undefined : await workspaceLocalBinDir(root);
  const previous = session.agent.beforeToolCall;
  let scratch: Promise<string> | undefined;
  session.agent.beforeToolCall = async (context, signal) => {
    const {
      args,
      toolCall: { name },
    } = context;
    if (allowed && taskTools) {
      if (!taskTools.includes(name)) {
        return { block: true, reason: "Selected files only. No shell or whole-file writes." };
      }
      const path = args && typeof args === "object" && "path" in args ? args.path : undefined;
      if (typeof path !== "string" || !allowed.has(path) || !(await selectedFile(root, path))) {
        return {
          block: true,
          reason: "This file is not one you selected or is no longer a regular file.",
        };
      }
      return previous?.(context, signal);
    }
    const result = await previous?.(context, signal);
    if (result?.block) return result;
    if (!args || typeof args !== "object") return result;
    if (name === "write" || name === "edit") {
      const target =
        "path" in args &&
        typeof args.path === "string" &&
        (await fileTarget(root, workspace, args.path));
      if (!target) {
        return {
          block: true,
          reason:
            "Task writes require a regular file inside the current checkout. Use a project-relative path.",
        };
      }
      if (target.split(sep).some((part) => part.toLowerCase() === ".git")) {
        return { block: true, reason: "Git metadata is read-only during an approved task." };
      }
      if (name === "write" && (!changes || changes.has(target))) {
        return {
          block: true,
          reason:
            "This file may contain unfinished work. Read it and use edit for a focused change.",
        };
      }
    }
    if (name === "bash") {
      if (!("command" in args) || typeof args.command !== "string")
        return { block: true, reason: "Expected a shell command." };
      if (requestsBulkCleanup(args.command)) {
        return {
          block: true,
          reason:
            "Bulk cleanup blocked. Keep existing files and run checks without cleanup. If cleanup is necessary, stop and ask the user.",
        };
      }
      if (process.platform !== "darwin") return result;
      scratch ??= mkdtemp(join(tmpdir(), "pi-task-")).then((path) => realpath(path));
      const [temp, shimDir] = await Promise.all([scratch, ensureMacMktempShimDir()]);
      const taskPath = buildTaskShellPath(process.env.PATH ?? "", {
        prepend: [shimDir],
        append: localBin ? [localBin] : [],
      });
      const shell = getShellConfig(session.settingsManager.getShellPath());
      args.command =
        "exec " +
        [
          "/usr/bin/sandbox-exec",
          "-D",
          "ROOT=" + root,
          "-D",
          "TEMP=" + temp,
          ...policy,
          "/usr/bin/env",
          "GIT_OPTIONAL_LOCKS=0",
          "PATH=" + taskPath,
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
    if (taskTools) session.setActiveToolsByName(taskTools);
    await prompt(previousTools);
  } finally {
    if (previous) session.agent.beforeToolCall = previous;
    else delete session.agent.beforeToolCall;
    // Ordinary work keeps the loadout it had before the task.
    if (previousTools) session.setActiveToolsByName(previousTools);
  }
}
