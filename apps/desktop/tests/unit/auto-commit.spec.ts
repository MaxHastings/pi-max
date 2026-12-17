import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import {
  DEFAULT_SUGGESTION_PROMPTS,
  parseSuggestionPrompts,
} from "../../contracts/suggestion-prompts";
import { autoCommitVerifiedTask } from "../../electron/platform/files/auto-commit";
import { isolatedGitEnvironment } from "../../electron/platform/files/git-environment";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", [...args], {
    cwd,
    env: isolatedGitEnvironment(),
  });
  return stdout.trim();
}

test("autoCommitVerifiedTask commits verified changes, respects .gitignore, and skips unsafe states", async () => {
  const plainDir = await mkdtemp(join(tmpdir(), "pi-autocommit-plain-"));
  const repoDir = await mkdtemp(join(tmpdir(), "pi-autocommit-repo-"));
  try {
    // Non-git folder skips cleanly.
    await writeFile(join(plainDir, "note.txt"), "hello\n");
    expect(await autoCommitVerifiedTask(plainDir, "Add note")).toEqual({
      status: "skipped",
      reason: "not-a-git-repo",
    });

    // Initialize git repo with local author identity.
    await git(repoDir, ["init"]);
    await git(repoDir, ["config", "user.name", "Pi Test"]);
    await git(repoDir, ["config", "user.email", "pi@example.com"]);
    await writeFile(join(repoDir, ".gitignore"), "ignored.log\n");
    await writeFile(join(repoDir, "README.md"), "# Demo\n");
    await git(repoDir, ["add", "-A"]);
    await git(repoDir, ["commit", "-m", "Initial commit"]);

    // Clean repo returns clean without creating an empty commit.
    expect(await autoCommitVerifiedTask(repoDir, "Nothing changed")).toEqual({ status: "clean" });

    // New tracked + ignored files: commits only non-ignored files with the task title.
    await writeFile(join(repoDir, "feature.rs"), "pub fn ok() -> bool { true }\n");
    await writeFile(join(repoDir, "ignored.log"), "do not commit\n");
    const committed = await autoCommitVerifiedTask(
      repoDir,
      "Add feature.rs returning true and verify with cargo test.",
    );
    expect(committed.status).toBe("committed");
    if (committed.status === "committed") {
      expect(committed.hash.length).toBeGreaterThan(0);
      expect(committed.subject).toContain("Add feature.rs");
    }
    const lastSubject = await git(repoDir, ["log", "-1", "--pretty=%s"]);
    expect(lastSubject).toContain("Add feature.rs");
    const trackedFiles = await git(repoDir, ["ls-files"]);
    expect(trackedFiles).toContain("feature.rs");
    expect(trackedFiles).not.toContain("ignored.log");

    // In-progress merge skips safely without committing.
    await writeFile(join(repoDir, ".git", "MERGE_HEAD"), "deadbeef\n");
    await writeFile(join(repoDir, "during-merge.txt"), "wait\n");
    expect(await autoCommitVerifiedTask(repoDir, "Mid-merge change")).toEqual({
      status: "skipped",
      reason: "git-operation-in-progress",
    });
  } finally {
    await rm(plainDir, { recursive: true, force: true });
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("parseSuggestionPrompts defaults autoCommitTasks to true and persists explicit false", () => {
  expect(parseSuggestionPrompts({ ...DEFAULT_SUGGESTION_PROMPTS }).autoCommitTasks).toBe(true);
  expect(
    parseSuggestionPrompts({ ...DEFAULT_SUGGESTION_PROMPTS, autoCommitTasks: false })
      .autoCommitTasks,
  ).toBe(false);
});
