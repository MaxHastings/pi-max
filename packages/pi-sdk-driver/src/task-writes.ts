import { constants } from "node:fs";
import { access, lstat, realpath, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";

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

const REFERENCE_PATH_PATTERN =
  /(?:^|[\s"'`([{:;,=])((?:~\/|\/|(?:Users|home)\/|[A-Za-z]:[\\/])[^\s"'`<>()[\]{}|;]+)/g;

function extractCandidateReferencePaths(text: string): string[] {
  const home = homedir();
  const candidates: string[] = [];
  for (const match of text.matchAll(REFERENCE_PATH_PATTERN)) {
    const raw = (match[1] ?? "").replace(/[.,;:!?)\]}'"]+$/, "");
    if (!raw || raw.startsWith("//") || raw.includes("://")) continue;
    if (raw.startsWith("~/")) {
      candidates.push(join(home, raw.slice(2)));
    } else if (/^(?:Users|home)\//.test(raw)) {
      candidates.push(`/${raw}`);
    } else {
      candidates.push(raw);
    }
  }
  return candidates;
}

/**
 * Resolve explicit local directory/file paths referenced in a discovery prompt
 * (e.g. a sibling repo path in Project Direction) for read-only inspection.
 * Never grants filesystem roots, `/Users`, or the user's home directory itself.
 */
export async function resolvePromptReferenceRoots(
  texts: readonly string[],
): Promise<readonly string[]> {
  const homeReal = await realpath(homedir()).catch(() => homedir());
  const homeParent = dirname(homeReal);
  const roots = new Set<string>();
  const seen = new Set<string>();

  for (const text of texts) {
    for (const candidate of extractCandidateReferencePaths(text)) {
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      const resolved = await realpath(candidate).catch(() => undefined);
      if (!resolved) continue;
      if (dirname(resolved) === resolved || resolved === homeReal || resolved === homeParent) {
        continue;
      }
      roots.add(resolved);
    }
  }
  return [...roots];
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

// Catch direct cleanup requests before dispatching any part of a command chain.
// This is an accident guard, not a shell interpreter.
function isSafeTempSubpath(target: string): boolean {
  if (!target || /[*?[$`\\]/.test(target) || target.split("/").includes("..")) return false;
  const normalized = posix.normalize(target.replaceAll("\\", "/"));
  if (normalized.includes("..")) return false;
  const tempRoots = ["/tmp", "/private/tmp", tmpdir().replaceAll("\\", "/").replace(/\/+$/, "")];
  return tempRoots.some(
    (root) =>
      root.length > 1 && normalized.startsWith(`${root}/`) && normalized.length > root.length + 1,
  );
}

export function requestsBulkCleanup(command: string): boolean {
  const words: string[] = [];
  function cleanup(): boolean {
    let index = 0;
    while (/^(?:\w+=|(?:env|command|exec|sudo)$)/.test(words[index] ?? "")) index++;
    const program = words[index]?.split("/").pop();
    const args = words.slice(index + 1);
    if (program === "rm") {
      let recursive = false;
      let pastFlags = false;
      const targets: string[] = [];
      for (const arg of args) {
        if (!pastFlags && arg === "--") {
          pastFlags = true;
          continue;
        }
        if (!pastFlags && arg.startsWith("-")) {
          if (/^(?:--recursive|-[a-zA-Z]*[rR][a-zA-Z]*)$/.test(arg)) recursive = true;
        } else {
          targets.push(arg);
        }
      }
      if (recursive) {
        return targets.length === 0 || !targets.every(isSafeTempSubpath);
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

// Approved tasks run in the user's real developer environment. Direct write/edit
// tools stay inside the current checkout (and out of .git metadata), explicit
// file scopes stay enforced, and bulk cleanup commands are guarded.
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
  const previous = session.agent.beforeToolCall;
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
