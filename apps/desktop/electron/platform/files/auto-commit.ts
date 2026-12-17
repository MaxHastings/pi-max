import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { taskTitle } from "../../../contracts/suggestion-prompts";
import { isolatedGitEnvironment } from "./git-environment";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 15_000;
const IN_PROGRESS_MARKERS = [
  "MERGE_HEAD",
  "REBASE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "rebase-merge",
  "rebase-apply",
] as const;

export type AutoCommitResult =
  | { readonly status: "committed"; readonly hash: string; readonly subject: string }
  | { readonly status: "clean" }
  | { readonly status: "skipped"; readonly reason: string; readonly detail?: string };

async function runGit(cwd: string, args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", [...args], {
    cwd,
    env: isolatedGitEnvironment(),
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout.trim();
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export function buildAutoCommitSubject(taskText: string): string {
  const singleLine = taskTitle(taskText).replace(/\s+/g, " ").trim();
  if (!singleLine) return "Complete Pi-Max task";
  if (singleLine.length <= 72) return singleLine;
  return `${singleLine.slice(0, 71).trimEnd()}…`;
}

/**
 * Create a local git commit for a cleanly completed, empirically verified task.
 * Never pushes, never amends, never bypasses hooks, and skips safely if the
 * workspace is not a git repo, has no changes, or is mid-merge/rebase.
 */
export async function autoCommitVerifiedTask(
  workspacePath: string,
  taskText: string,
): Promise<AutoCommitResult> {
  let rawGitDir: string;
  try {
    rawGitDir = await runGit(workspacePath, ["rev-parse", "--git-dir"]);
  } catch {
    return { status: "skipped", reason: "not-a-git-repo" };
  }
  const gitDir = resolve(workspacePath, rawGitDir);
  for (const marker of IN_PROGRESS_MARKERS) {
    if (await exists(resolve(gitDir, marker))) {
      return { status: "skipped", reason: "git-operation-in-progress" };
    }
  }

  let porcelain: string;
  try {
    porcelain = await runGit(workspacePath, ["status", "--porcelain"]);
  } catch {
    return { status: "skipped", reason: "status-failed" };
  }
  if (!porcelain) {
    return { status: "clean" };
  }

  const subject = buildAutoCommitSubject(taskText);
  try {
    await runGit(workspacePath, ["add", "-A"]);
    const staged = await runGit(workspacePath, ["diff", "--cached", "--name-only"]);
    if (!staged) {
      return { status: "clean" };
    }
    await runGit(workspacePath, ["commit", "-m", subject]);
    const hash = await runGit(workspacePath, ["rev-parse", "--short", "HEAD"]).catch(() => "");
    return { status: "committed", hash, subject };
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    return { status: "skipped", reason: "commit-failed", detail };
  }
}
