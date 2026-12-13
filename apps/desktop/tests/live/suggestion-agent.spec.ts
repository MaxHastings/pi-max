import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { expect, test, type Locator } from "@playwright/test";
import { DEFAULT_SUGGESTION_PROMPTS } from "../../contracts/suggestion-prompts";
import {
  launchDesktop,
  makeGitWorkspace,
  makeUserDataDir,
  openNewThreadSurface,
  waitForTimelineLayout,
} from "../helpers/electron-app";

test("shows real Build and Maintain conversation turns and inline actions", async ({}, testInfo) => {
  test.setTimeout(240_000);
  const source = process.env.PI_APP_REAL_AUTH_SOURCE_DIR;
  const provider = process.env.PI_GUI_PROVIDER;
  const model = process.env.PI_GUI_MODEL;
  if (process.env.PI_APP_REAL_AUTH !== "1" || !source || !provider || !model) {
    throw new Error("Real provider, model and auth source are required");
  }
  const workspace = await makeGitWorkspace("inline-suggestion-live");
  await writeFile(
    join(workspace, "AGENTS.md"),
    [
      "# Product direction",
      "",
      "Make a local note-taking app in app.ts.",
      "For each recommendation, read app.ts once and suggest one concrete change based on it.",
      "Use app.ts as the sole source for recommendations.",
      "",
    ].join("\n"),
  );
  await writeFile(
    join(workspace, "app.ts"),
    [
      'export const notes: string[] = ["first", "second"];',
      "/** Return the note at the requested index, or undefined if it is out of range. */",
      "export function getNote(index: number): string | undefined {",
      "  return notes[0];",
      "}",
      "",
    ].join("\n"),
  );
  await writeFile(join(workspace, "README.md"), "The note store is implemented in app.ts.\n");
  const profile = await makeUserDataDir();
  const app = await launchDesktop(profile, {
    realAuthSourceDir: source,
    enabledModels: [`${provider}/${model}`],
    initialWorkspaces: [workspace],
    envOverrides: { PI_APP_TEST_MODE: undefined },
  });
  try {
    await app.focusWindow();
    const page = await app.firstWindow();
    const doctor = await app.electronApp.evaluate(({ app, BrowserWindow }) => ({
      appPath: app.getAppPath(),
      pid: process.pid,
      profile: app.getPath("userData"),
      visible: Boolean(BrowserWindow.getAllWindows()[0]?.isVisible()),
      focused: Boolean(BrowserWindow.getAllWindows()[0]?.isFocused()),
      testMode: process.env.PI_APP_TEST_MODE ?? null,
      testHooks: "__PI_APP_TEST_HOOKS" in globalThis,
    }));
    await writeFile(testInfo.outputPath("doctor.json"), JSON.stringify(doctor, null, 2));
    expect(resolve(doctor.appPath)).toBe(resolve("apps/desktop"));
    expect(doctor).toMatchObject({
      profile,
      visible: true,
      focused: true,
      testMode: null,
      testHooks: false,
    });
    await openNewThreadSurface(page);
    const direction = page.getByLabel("Project direction", { exact: true });
    const goal = "Make a local note-taking app. Read only app.ts and suggest one concrete change.";
    await direction.fill(goal);
    await expect(page.getByTestId("new-thread-composer")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("direction-first.png") });
    const metrics: Record<string, number> = {};
    const users = page.locator(".timeline-item--user");
    const replies = page.locator(".timeline-item--assistant");
    const choices = page.getByRole("group", { name: "Suggestion actions" });
    const proposal = page.getByRole("region", { name: "Suggested task" });
    const stop = page.getByRole("button", { name: "Stop run" });
    const file = join(workspace, "app.ts");
    const before = await readFile(file, "utf8");
    const measure = async (name: string, button: Locator, prompt: string | RegExp) => {
      const startedAt = performance.now();
      const corrections = users.filter({ hasText: "Do not print tool requests." });
      const initialCorrections = await corrections.count();
      await button.click();
      await expect(users.last()).toContainText(prompt);
      metrics[`${name}Prompt`] = Math.round(performance.now() - startedAt);
      await writeFile(testInfo.outputPath("latency-ms.json"), JSON.stringify(metrics, null, 2));
      const another = page.getByRole("button", { name: "Give me another" });
      const retry = choices.getByRole("button", { name: "Retry", exact: true });
      // Stop can disappear between attempts. Only the settled action buttons
      // signal that discovery has handed control back to the user.
      const waitForResult = async () => {
        const result = another.or(retry);
        await result.waitFor({ state: "visible" });
        await expect(result).toBeEnabled();
        await expect(stop).toHaveCount(0);
      };
      await waitForResult();
      const automatic = (await corrections.count()) - initialCorrections;
      metrics[name + "AutomaticRetries"] = automatic;
      expect(automatic).toBeLessThanOrEqual(name === "another" ? 0 : 1);
      if (await retry.isVisible()) {
        metrics[name + "Retries"] = 1;
        await page.screenshot({ path: testInfo.outputPath(name + "-retry.png") });
        expect(await readFile(file, "utf8")).toBe(before);
        await retry.click();
        await expect(users.last()).toContainText(prompt);
        await waitForResult();
        await expect(another).toBeEnabled();
      }
      metrics[`${name}Reply`] = Math.round(performance.now() - startedAt);
      await writeFile(testInfo.outputPath("latency-ms.json"), JSON.stringify(metrics, null, 2));
    };

    await measure(
      "build",
      page.getByRole("button", { name: "Build", exact: true }),
      DEFAULT_SUGGESTION_PROMPTS["next-step"],
    );
    await expect(proposal.getByRole("button", { name: "Start task", exact: true })).toBeVisible();
    await expect(
      page
        .locator(".timeline-tool")
        .filter({ hasText: /read|grep/i })
        .first(),
    ).toBeVisible();
    expect(await readFile(file, "utf8")).toBe(before);
    await page.screenshot({ path: testInfo.outputPath("live-build-turn.png") });

    const draft = page.getByTestId("composer");
    await draft.fill("Keep this draft.");
    await waitForTimelineLayout(page);
    await measure(
      "another",
      page.getByRole("button", { name: "Give me another" }),
      DEFAULT_SUGGESTION_PROMPTS.another,
    );
    await expect(draft).toHaveValue("Keep this draft.");
    expect(await readFile(file, "utf8")).toBe(before);

    await openNewThreadSurface(page);
    await expect(direction).toHaveValue(goal);
    await measure(
      "maintain",
      page.getByRole("button", { name: "Maintain", exact: true }),
      DEFAULT_SUGGESTION_PROMPTS.maintain,
    );
    await expect(proposal.getByRole("button", { name: "Start task", exact: true })).toBeVisible();
    await expect(
      page
        .locator(".timeline-tool")
        .filter({ hasText: /read|grep/i })
        .first(),
    ).toBeVisible();
    await expect(replies.last()).toContainText(/notes|index|getNote/i);
    await expect(replies.last()).toContainText(/getNote|app\.ts/);
    expect(await readFile(file, "utf8")).toBe(before);
    await page.screenshot({ path: testInfo.outputPath("live-maintain-turn.png") });

    await waitForTimelineLayout(page);
    const approved = await proposal.locator(".task-proposal__text").innerText();
    expect(approved).toMatch(/getNote|app\.ts|index/i);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await proposal.getByRole("button", { name: "Edit", exact: true }).click();
    const task = page.getByRole("textbox", { name: "Task", exact: true });
    await expect(task).toHaveValue(approved.trim());
    const files = page.getByLabel("Files Pi may read and edit", { exact: true });
    await files.fill("app.ts");
    await expect(page.getByTestId("task-file-scope")).toContainText("No shell");
    const startTask = page.locator(".task-draft").getByRole("button", { name: "Start task" });
    await expect(startTask).toBeEnabled();
    const startingAt = performance.now();
    await startTask.click();
    await expect(users.last()).toContainText(DEFAULT_SUGGESTION_PROMPTS.start);
    metrics.startPrompt = Math.round(performance.now() - startingAt);
    await writeFile(testInfo.outputPath("latency-ms.json"), JSON.stringify(metrics, null, 2));
    await expect(page.getByTestId("turn-changes").last()).toBeVisible({ timeout: 75_000 });
    await expect(stop).toHaveCount(0, { timeout: 75_000 });
    expect(await readFile(file, "utf8")).not.toBe(before);
    await promisify(execFile)(
      process.execPath,
      [
        "--experimental-strip-types",
        "--input-type=module",
        "-e",
        'import {getNote} from "./app.ts"; import assert from "node:assert/strict"; assert.equal(getNote(1),"second"); assert.equal(getNote(9),undefined);',
      ],
      { cwd: workspace, timeout: 10000 },
    );
    metrics.startCompleted = Math.round(performance.now() - startingAt);
    await writeFile(testInfo.outputPath("latency-ms.json"), JSON.stringify(metrics, null, 2));
    const changeCard = page.getByTestId("turn-changes").last();
    await expect(changeCard.locator("summary")).toContainText(approved.trim());
    await expect(page.locator(".chat-header__title")).not.toHaveText("Maintain");
    await page.screenshot({ path: testInfo.outputPath("live-approved-work.png") });
    await waitForTimelineLayout(page);
    await changeCard.getByRole("button", { name: "Request fix" }).click();
    const fix = page.getByRole("region", { name: "Request a fix" });
    await expect(files).toHaveValue("app.ts");
    await expect(fix.locator("pre")).toContainText("app.ts");
    await expect(fix.locator("pre")).toContainText(approved.trim());
    await expect(fix.getByRole("button", { name: "Start task" })).toBeDisabled();
    await fix.getByRole("button", { name: "Cancel" }).click();
    await waitForTimelineLayout(page);
    await page
      .getByTestId("turn-changes")
      .last()
      .getByRole("button", { name: "Review", exact: true })
      .click();
    const panel = page.getByRole("region", { name: "Review", exact: true });
    const fileRow = panel.locator('.diff-panel__file[data-file-path="app.ts"]');
    await expect(fileRow).toBeVisible();
    if (!(await fileRow.getAttribute("class"))?.includes("diff-panel__file--selected")) {
      await fileRow.locator(".diff-panel__file-name").click();
    }
    await expect(panel.getByRole("region", { name: "Diff", exact: true })).toContainText(
      "notes[0]",
    );
    await page.screenshot({ path: testInfo.outputPath("live-review.png") });
  } finally {
    await app.close();
  }
});
