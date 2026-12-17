import { execFileSync } from "node:child_process";
import { link, mkdir, readFile, symlink, truncate, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  approvedTask,
  decisionReplyMessage,
  DELEGATE_DECISION_INSTRUCTION,
  taskInstruction,
  directionInstruction,
  DEFAULT_SUGGESTION_PROMPTS,
} from "../../contracts/suggestion-prompts";
import {
  commitAllInGitRepo,
  createNamedThread,
  desktopShortcut,
  getSelectedTranscript,
  initGitRepo,
  launchDesktop,
  makeWorkspace,
  makeUserDataDir,
  openNewThreadSurface,
  reviewScopeButton,
  seedAgentDir,
  selectSession,
  selectSidePanel,
  waitForTimelineLayout,
} from "../helpers/electron-app";
import {
  seedScriptedProvider,
  startScriptedOpenAiServer,
  type ScriptedChatRequest,
  type ScriptedReply,
} from "../helpers/scripted-openai-server";

const direction = "Make it easy to reopen a working file.";
const response = "Restore the last file by remembering its path on shutdown.";
const another = "Add a recent files list. Show the most recent paths after reopening.";
const cleaned = "Persist recent file paths and show them in a list when the editor reopens.";
const buildPrompt = "Find a small feature for the file picker.\nUse recent work for context.";
const maintainPrompt = "Find friction in the way the editor opens files.";
const anotherSuggestionPrompt = "Offer one different idea for the editor.";
const cleanupPrompt = "Rewrite the suggestion as a single actionable sentence.";
const trySuggestionPrompt = "Implement that idea if it still fits.";

async function openPrompts(page: Page) {
  await page.keyboard.press(desktopShortcut(","));
  await page
    .getByRole("navigation", { name: "Settings sections" })
    .getByRole("button", { name: "Prompts", exact: true })
    .click();
}

async function closeSettings(page: Page) {
  await page.getByRole("button", { name: "Back to app" }).click();
}

function deferred() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

async function setup(
  reply: (
    request: ScriptedChatRequest,
    signal: AbortSignal,
  ) => ScriptedReply | Promise<ScriptedReply>,
) {
  const server = await startScriptedOpenAiServer(reply);
  const profile = await makeUserDataDir();
  const agentDir = join(profile, "agent");
  const workspace = await makeWorkspace("suggestion-thread");
  await initGitRepo(workspace);
  const file = join(workspace, "feature.ts");
  await writeFile(file, "export const feature = true;\n");
  await commitAllInGitRepo(workspace, "Add feature");
  await writeFile(join(workspace, "..", "outside.txt"), "outside-only content");
  await seedScriptedProvider(agentDir, server.baseUrl);
  const launch = (envOverrides: Record<string, string> = {}) =>
    launchDesktop(profile, {
      agentDir,
      initialWorkspaces: [workspace],
      testMode: "background",
      envOverrides,
    });
  return { server, launch, file, profile };
}

const requestText = (request: ScriptedChatRequest) =>
  request.messages.filter(({ role }) => role === "user").at(-1)?.content ?? "";

function expectFreshRequest(request: ScriptedChatRequest, text: string) {
  const messages = request.messages.filter(({ role }) => ["assistant", "user"].includes(role));
  expect(messages).toEqual([
    { role: "user", content: expect.stringContaining("<summary>\nA fresh task starts here.") },
    { role: "user", content: text },
  ]);
}

test("new thread preserves direction on a failed rewrite and when creating a task", async () => {
  const { server, launch } = await setup(() => ({
    text: "I don't have any prior context about this project. What are you building?",
  }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    const field = page.getByLabel("Project direction", { exact: true });
    await field.fill(direction);
    await page.getByRole("button", { name: "Refine direction" }).click();
    await expect(page.getByRole("alert")).toContainText("unchanged");
    await expect(field).toHaveValue(direction);
    await page.getByRole("button", { name: "Create task", exact: true }).click();
    await page.getByRole("textbox", { name: "Task", exact: true }).fill("describe this app");
    await page.getByRole("button", { name: "Start task", exact: true }).click();
    await expect(page.locator(".timeline-item--assistant")).toContainText("prior context");
    await openNewThreadSurface(page);
    await expect(field).toHaveValue(direction);
  } finally {
    await app.close();
    await server.close();
  }
});

test("Create task opens a draft on new and existing threads and keeps a selected reply separate", async ({}, info) => {
  const held = deferred();
  const recommendation = "The editor forgets the last file. Would you like me to fix it?";
  const { server, launch } = await setup((request) =>
    request.messages.some(
      ({ role, content }) =>
        role === "system" && content.startsWith(DEFAULT_SUGGESTION_PROMPTS.prepare),
    )
      ? { text: "Restore the last file on startup.", finishAfter: held.promise }
      : { text: recommendation },
  );
  const app = await launch();
  try {
    const page = await app.firstWindow();
    const dialog = page.getByRole("region", { name: "Create task" });
    const task = dialog.getByRole("textbox", { name: "Task" });
    const start = dialog.getByRole("button", { name: "Start task" });
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Create task", exact: true }).click();
    await expect(task).toBeFocused();
    await expect(start).toBeDisabled();
    expect(server.requests).toHaveLength(0);
    await task.fill("Describe what the editor forgets.");
    await start.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".chat-header__title")).toHaveText(
      "Describe what the editor forgets.",
    );
    const reply = page.locator(".timeline-item--assistant").getByText(recommendation);
    await expect(reply).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop run" })).toHaveCount(0);
    expect(server.requests.map(requestText)).toEqual([
      approvedTask(DEFAULT_SUGGESTION_PROMPTS.start, "Describe what the editor forgets."),
    ]);

    const actions = page.getByRole("group", { name: "Suggestion actions" });
    await actions.getByRole("button", { name: "Create task" }).click();
    await expect(task).toHaveValue("");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(server.requests).toHaveLength(1);

    await waitForTimelineLayout(page);
    await reply.click({ button: "right" });
    await page
      .locator("[data-message-workflow-menu]")
      .getByRole("button", { name: "Create task" })
      .click();
    await expect(dialog.locator("pre")).toHaveText(recommendation);
    const status = dialog.getByRole("status");
    await expect(status).toHaveText("Refining task…");
    await expect(start).toBeDisabled();
    await expect(task).toHaveValue(recommendation);
    await page.screenshot({ path: info.outputPath("task-refining.png") });
    held.open();
    await expect(status).toHaveText("Task refined");
    await expect(start).toBeEnabled();
    await page.screenshot({ path: info.outputPath("create-task-reference.png") });
    await expect(task).toHaveValue("Restore the last file on startup.");
    expect(server.requests).toHaveLength(2);
    await dialog.getByRole("button", { name: "Undo" }).click();
    await expect(task).toHaveValue(recommendation);
    await expect(status).toBeEmpty();
    await task.fill("fix the reopen thing");
    await dialog.getByRole("button", { name: "Refine", exact: true }).click();
    await expect(task).toHaveValue("Restore the last file on startup.");
    await expect(status).toHaveText("Task refined");
    const refinement = server.requests.at(-1)!;
    expect(refinement.toolNames).toEqual([]);
    expect(refinement.messages.map(({ role }) => role)).toEqual(["system", "user", "user"]);
    expect(refinement.messages[0]?.content).toContain("Draft only.");
    expect(refinement.messages[1]?.content).toContain(
      `<reference>\n${recommendation}\n</reference>`,
    );
    expect(requestText(refinement)).toBe("fix the reopen thing");

    await start.click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(() => server.requests.length).toBe(4);
    const execution = server.requests.at(-1)!;
    expect(execution.toolNames).toContain("write");
    const messages = execution.messages.filter(({ role }) => role === "user");
    expect(messages.at(-2)?.content).toContain(`<reference>\n${recommendation}\n</reference>`);
    expect(messages.at(-1)?.content).toBe(
      approvedTask(DEFAULT_SUGGESTION_PROMPTS.start, "Restore the last file on startup."),
    );
    await expect(
      page.locator(".timeline-summary").filter({ hasText: "Fresh context" }),
    ).toHaveCount(1);
  } finally {
    held.open();
    await app.close();
    await server.close();
  }
});

test("compare and reset all prompt wording without changing context or saving early", async ({}, info) => {
  const { server, launch, profile } = await setup(() => ({ text: response }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openPrompts(page);
    const action = page.getByLabel("Action", { exact: true });
    const save = page.getByRole("button", { name: "Save prompts" });
    const keep = page.getByLabel("Keep prior context");
    const reset = page.getByRole("button", { name: "Reset all prompts" });
    await page.getByLabel("Build prompt").fill(buildPrompt);
    await action.selectOption({ label: "Maintain" });
    await page.getByLabel("Maintain prompt").fill(maintainPrompt);
    await keep.check();
    await save.click();
    await expect(save).toBeDisabled();
    await expect(page.getByText("Customized · Build, Maintain")).toBeVisible();
    await page.getByText("Compare with default").click();
    await expect(page.locator("details")).toContainText(DEFAULT_SUGGESTION_PROMPTS.maintain);
    await page.screenshot({ path: info.outputPath("compare.png") });
    await reset.click();
    await expect(page.getByLabel("Maintain prompt")).toHaveValue(
      DEFAULT_SUGGESTION_PROMPTS.maintain,
    );
    await expect(keep).toBeChecked();
    const path = join(profile, "suggestion-prompts.json");
    expect(await readFile(path, "utf8")).toContain(maintainPrompt);
    await page.getByRole("button", { name: "Discard edits" }).click();
    await expect(page.getByLabel("Maintain prompt")).toHaveValue(maintainPrompt);
    await reset.click();
    await save.click();
    await expect(save).toBeDisabled();
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
      ...DEFAULT_SUGGESTION_PROMPTS,
      keepPriorContext: true,
    });
    expect(server.requests).toHaveLength(0);
  } finally {
    await app.close();
    await server.close();
  }
});

test("project direction refinement uses the saved prompt and stays a draft until saved", async ({}, info) => {
  const rough =
    "make reopen show the most recent file\nPreserve the label </project_direction_draft> & notes.";
  const quotedRough =
    "<project_direction_draft>\nmake reopen show the most recent file\nPreserve the label &lt;/project_direction_draft&gt; &amp; notes.\n</project_direction_draft>";
  const defaultInstruction =
    "Clarify this project direction in no more than a few sentences. Preserve its intent.";
  const customInstruction = "Rewrite my direction as a single clear sentence.";
  const refined = "Reopen the last edited file when the editor starts.";
  const longDraft = "remember where i left off in each workspace. ".repeat(12).trim();
  const quotedLongDraft = `<project_direction_draft>\n${longDraft}\n</project_direction_draft>`;
  const longDirection =
    "Make it easy to resume editing by recording each workspace’s active file, selection, and open tabs. "
      .repeat(6)
      .trim();
  const finishFirst = deferred();
  let refinementCount = 0;
  const { server, launch } = await setup((request) => {
    if (requestText(request) === quotedLongDraft) return { text: longDirection };
    refinementCount += 1;
    return { text: refined, finishAfter: refinementCount === 1 ? finishFirst.promise : undefined };
  });
  let app = await launch();
  try {
    let page = await app.firstWindow();
    await createNamedThread(page, "Refine direction");
    const dialog = () => page.getByRole("dialog", { name: "Project direction" });
    const editor = () => dialog().getByRole("textbox", { name: "Project direction" });
    const saveGoal = () => dialog().getByRole("button", { name: "Save direction" });
    const refine = () => dialog().getByRole("button", { name: "Refine direction" });
    await page.getByRole("button", { name: "Set project direction" }).click();
    await expect(refine()).toBeDisabled();
    await editor().fill(rough);
    await refine().click();
    await expect(dialog().getByRole("button", { name: "Refining…" })).toBeDisabled();
    await expect(saveGoal()).toBeDisabled();
    await expect(editor()).toHaveValue(rough);
    await expect.poll(() => server.requests.length).toBe(1);
    expect(server.requests[0]?.messages).toEqual([
      { role: "system", content: directionInstruction(defaultInstruction) },
      { role: "user", content: quotedRough },
    ]);
    expect(server.requests[0]?.toolNames).toEqual([]);
    finishFirst.open();
    await expect(editor()).toHaveValue(refined);
    await page.screenshot({ path: info.outputPath("refined-direction-draft.png") });
    await dialog().getByRole("button", { name: "Undo" }).click();
    await expect(editor()).toHaveValue(rough);
    await dialog().getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("button", { name: "Set project direction" })).toBeVisible();

    await openPrompts(page);
    await page
      .getByLabel("Action", { exact: true })
      .selectOption({ label: "Refine project direction" });
    const promptEditor = page.getByRole("textbox", { name: "Refine project direction prompt" });
    await expect(promptEditor).toHaveValue(defaultInstruction);
    await promptEditor.fill(customInstruction);
    await page.getByRole("button", { name: "Reset to default" }).click();
    await expect(promptEditor).toHaveValue(defaultInstruction);
    await promptEditor.fill(customInstruction);
    await expect(page.getByTestId("suggestion-message-preview")).toHaveText(
      `${directionInstruction(customInstruction).replace(/\s+/g, " ")} <project_direction_draft> make it easier to get back to the file i was editing </project_direction_draft>`,
    );
    const saveSettings = page.getByRole("button", { name: "Save prompts" });
    await saveSettings.click();
    await expect(saveSettings).toBeDisabled();
    await app.close();

    app = await launch();
    page = await app.firstWindow();
    await createNamedThread(page, "Check saved refinement");
    await page.getByRole("button", { name: "Set project direction" }).click();
    await editor().fill(longDraft);
    await expect(editor()).toHaveValue(longDraft);
    await refine().click();
    await expect(editor()).toHaveValue(longDirection);
    expect(server.requests.at(-1)?.messages).toEqual([
      { role: "system", content: directionInstruction(customInstruction) },
      { role: "user", content: quotedLongDraft },
    ]);
    await expect(page.getByRole("button", { name: "Set project direction" })).toBeVisible();
    await saveGoal().click();
    await expect(dialog()).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Edit project direction" })).toContainText(
      longDirection,
    );
    await expect(page.locator(".timeline-item--user, .timeline-item--assistant")).toHaveCount(0);
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await openNewThreadSurface(page);
    await expect(page.getByLabel("Project direction", { exact: true })).toHaveValue(longDirection);
    await page.getByRole("button", { name: "Build", exact: true }).click();
    await expect
      .poll(() => requestText(server.requests.at(-1)!))
      .toBe(`${DEFAULT_SUGGESTION_PROMPTS["next-step"]}\n\nProject direction: ${longDirection}`);
  } finally {
    finishFirst.open();
    await app.close();
    await server.close();
  }
});

test("project direction dialog fills the window while settings dialogs stay compact", async ({}, info) => {
  const profile = await makeUserDataDir();
  const agentDir = join(profile, "agent");
  const workspace = await makeWorkspace("direction-modal-sizing");
  // No default model and no saved OpenAI auth, so the Providers section always offers the API key dialog.
  await seedAgentDir(agentDir, {
    withOpenAiAuth: false,
    withDefaultModel: false,
    enabledModels: ["openai/gpt-5"],
  });
  const app = await launchDesktop(profile, {
    agentDir,
    initialWorkspaces: [workspace],
    scrubProviderEnv: true,
    testMode: "background",
  });
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "Direction modal sizing");
    await page.getByRole("button", { name: "Set project direction" }).click();
    const dialog = page.getByRole("dialog", { name: "Project direction" });
    const editor = dialog.getByRole("textbox", { name: "Project direction" });
    await expect(editor).toBeEnabled();
    const windowWidth = await page.evaluate(() => window.innerWidth);
    const directionBox = await dialog.boundingBox();
    expect(directionBox?.width ?? 0).toBeGreaterThanOrEqual(windowWidth * 0.6);
    await page.screenshot({ path: info.outputPath("direction-dialog-large.png") });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await page.keyboard.press(desktopShortcut(","));
    await expect(page.getByTestId("settings-surface")).toBeVisible();
    await page.getByRole("button", { name: "Providers", exact: true }).click();
    await expect(page.locator(".view-header__title")).toHaveText("Providers");

    await page.getByRole("button", { name: "Add endpoint", exact: true }).click();
    const endpointDialog = page.getByTestId("custom-endpoint-dialog");
    await expect(endpointDialog).toBeVisible();
    expect(Math.round((await endpointDialog.boundingBox())?.width ?? 0)).toBe(560);
    await page.keyboard.press("Escape");
    await expect(endpointDialog).toHaveCount(0);

    const availableProviders = page.getByTestId("settings-available-providers");
    await page.getByLabel("Search providers").fill("openai");
    const openAiRow = availableProviders.locator(".settings-row", {
      has: page.locator(".settings-row__title", { hasText: /^OpenAI$/ }),
    });
    await openAiRow.getByRole("button", { name: "Set API key" }).click();
    const apiKeyDialog = page.getByTestId("provider-api-key-dialog");
    await expect(apiKeyDialog).toBeVisible();
    expect(Math.round((await apiKeyDialog.boundingBox())?.width ?? 0)).toBe(560);
    await apiKeyDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(apiKeyDialog).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("Build and Maintain use visible, read-only conversation turns and send inline follow-ups", async ({}, testInfo) => {
  const finishBuild = deferred();
  const finishCleanup = deferred();
  const { server, launch, file, profile } = await setup((request) => {
    const input = requestText(request);
    if (request.messages[0]?.content.startsWith(cleanupPrompt)) {
      return { text: cleaned, finishAfter: finishCleanup.promise };
    }
    if (input.includes("The list shows duplicates")) return { text: "Checked duplicate paths." };
    if (input.startsWith(trySuggestionPrompt)) {
      if (request.messages.at(-1)?.role !== "tool") {
        return {
          tool: "write",
          args: { path: "feature.ts", content: "export const recent = true;\n" },
        };
      }
      return { text: "Added the recent files list." };
    }
    const last = request.messages.at(-1);
    if (input === anotherSuggestionPrompt) {
      if (last?.role !== "tool") return { tool: "read", args: { path: "feature.ts" } };
      if (last.content.includes("export const feature")) {
        return { tool: "write", args: { path: "feature.ts", content: "unexpected edit" } };
      }
      return { text: another };
    }
    if (input.startsWith(maintainPrompt)) {
      if (last?.role !== "tool") return { tool: "read", args: { path: "../outside.txt" } };
      return { text: "I need more evidence. Which part of the editor is failing?" };
    }
    if (last?.role !== "tool") return { tool: "read", args: { path: "feature.ts" } };
    return { text: response, finishAfter: finishBuild.promise };
  });
  let app = await launch();
  try {
    let page = await app.firstWindow();
    await openPrompts(page);
    const action = () => page.getByLabel("Action", { exact: true });
    const preview = () => page.getByTestId("suggestion-message-preview");
    const save = () => page.getByRole("button", { name: "Save prompts" });
    const editor = () => page.getByRole("textbox", { name: / prompt$/ });
    await expect(editor()).toHaveValue(DEFAULT_SUGGESTION_PROMPTS["next-step"]);
    await editor().fill("  ");
    await expect(save()).toBeDisabled();
    await expect(page.getByRole("alert")).toHaveText("Enter a prompt for Build before saving.");
    await page.getByRole("button", { name: "Reset to default" }).click();
    await expect(editor()).toHaveValue(DEFAULT_SUGGESTION_PROMPTS["next-step"]);

    for (const [label, prompt] of [
      ["Build", buildPrompt],
      ["Maintain", maintainPrompt],
      ["Give me another", anotherSuggestionPrompt],
      ["Refine task", cleanupPrompt],
      ["Start task", trySuggestionPrompt],
    ] as const) {
      await action().selectOption({ label });
      const key = (await action().inputValue()) as keyof typeof DEFAULT_SUGGESTION_PROMPTS;
      await editor().fill(key === "prepare" ? "  " : prompt);
      if (key === "prepare") {
        await expect(save()).toBeDisabled();
        await expect(page.getByRole("alert")).toHaveText(
          "Enter a prompt for Refine task before saving.",
        );
      }
      await page.getByRole("button", { name: "Reset to default" }).click();
      await expect(editor()).toHaveValue(DEFAULT_SUGGESTION_PROMPTS[key]);
      await editor().fill(prompt);
      if (key === "start") {
        expect(await preview().textContent()).toBe(
          approvedTask(
            prompt,
            "Remember the last open file and restore it when the editor starts.",
          ),
        );
      } else if (key === "prepare") {
        expect(await preview().textContent()).toBe(
          taskInstruction(prompt) +
            "\n\nRemember the last open file and restore it when the editor starts.",
        );
        await page.screenshot({ path: testInfo.outputPath("cleanup-prompt-preview.png") });
      } else {
        expect(await preview().textContent()).toBe(prompt);
      }
    }
    await action().selectOption({ label: "Build" });
    await page.getByLabel("Include an example project direction").check();
    const buildMessage = `${buildPrompt}\n\nProject direction: ${direction}`;
    for (const [label, context] of [
      ["A file", "Focus on this file: src/recent-files.ts"],
      ["A folder", "Focus on this directory: src/editor"],
      [
        "A code excerpt",
        "Code excerpt in src/recent-files.ts:12:\n\n    const recentFiles: string[] = [];",
      ],
      [
        "A conversation passage",
        "Selected message passage:\n\nThe editor forgets its last file when it closes.",
      ],
    ] as const) {
      await page.getByLabel("Example selected context").selectOption({ label });
      expect(await preview().textContent()).toBe(`${buildMessage}\n\n${context}`);
    }
    await page.screenshot({ path: testInfo.outputPath("prompt-preview.png") });
    await page
      .getByLabel("Example selected context")
      .selectOption({ label: "No selected context" });
    expect(await preview().textContent()).toBe(buildMessage);
    const promptsPath = join(profile, "suggestion-prompts.json");
    await expect(readFile(promptsPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await save().click();
    await expect(save()).toBeDisabled();
    const savedBeforeEdits = await readFile(promptsPath, "utf8");
    await closeSettings(page);
    await openNewThreadSurface(page);
    let directionInput = page.getByLabel("Project direction", { exact: true });
    await directionInput.fill(direction);
    await expect(page.getByTestId("new-thread-composer")).toHaveCount(0);
    const startedAt = performance.now();
    await page.getByRole("button", { name: "Build", exact: true }).click();
    let user = page.locator(".timeline-item--user");
    let assistant = page.locator(".timeline-item--assistant");
    await expect(user.first()).toContainText("Find a small feature for the file picker.");
    const promptMs = Math.round(performance.now() - startedAt);
    await expect(assistant.getByText("Restore the last file", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop run" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try this", exact: true })).toHaveCount(0);
    expect(server.requests[0]?.toolNames).toEqual(
      expect.arrayContaining(["read", "find", "ls", "grep"]),
    );
    expect(server.requests[0]?.toolNames).not.toContain("write");
    await expect(page.locator(".timeline-tool").filter({ hasText: "feature.ts" })).toBeVisible();
    const exactPrompt = requestText(server.requests[0]!);
    expect(exactPrompt).toBe(buildMessage);
    expect((await getSelectedTranscript(page))?.transcript).toContainEqual(
      expect.objectContaining({ kind: "message", role: "user", text: exactPrompt }),
    );
    finishBuild.open();
    let chooser = page.getByRole("group", { name: "Suggestion actions" });
    await expect(chooser.getByRole("button", { name: "Try this" })).toBeVisible();
    await writeFile(testInfo.outputPath("latency-ms.json"), JSON.stringify({ promptMs }));
    await page.screenshot({ path: testInfo.outputPath("inline-choices.png") });

    let draft = page.getByTestId("composer");
    await draft.fill("Keep this unsent.");
    await openPrompts(page);
    await expect(editor()).toHaveValue(buildPrompt);
    const changedBuild = "This edited Build prompt is for future suggestions.";
    await editor().fill(changedBuild);
    await closeSettings(page);
    await openPrompts(page);
    await expect(editor()).toHaveValue(changedBuild);
    await page.getByRole("button", { name: "Discard edits" }).click();
    await expect(editor()).toHaveValue(buildPrompt);
    await editor().fill(changedBuild);
    expect(await readFile(promptsPath, "utf8")).toBe(savedBeforeEdits);
    await save().click();
    await expect(save()).toBeDisabled();
    await closeSettings(page);
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    directionInput = page.getByLabel("Project direction", { exact: true });
    user = page.locator(".timeline-item--user");
    assistant = page.locator(".timeline-item--assistant");
    chooser = page.getByRole("group", { name: "Suggestion actions" });
    draft = page.getByTestId("composer");
    await expect(draft).toHaveValue("Keep this unsent.");
    await expect(chooser.getByRole("button", { name: "Try this" })).toBeVisible();
    await openPrompts(page);
    await expect(editor()).toHaveValue(changedBuild);
    for (const [label, prompt] of [
      ["Maintain", maintainPrompt],
      ["Give me another", anotherSuggestionPrompt],
      ["Refine task", cleanupPrompt],
      ["Start task", trySuggestionPrompt],
    ] as const) {
      await action().selectOption({ label });
      await expect(editor()).toHaveValue(prompt);
    }
    await closeSettings(page);
    await waitForTimelineLayout(page);
    await chooser.getByRole("button", { name: "Give me another" }).click();
    await expect(user.last()).toContainText(anotherSuggestionPrompt);
    await expect(assistant.getByText(another)).toBeVisible();
    expect(await readFile(file, "utf8")).toBe("export const feature = true;\n");
    await expect(chooser.getByRole("button", { name: "Try this" })).toBeVisible();
    await expect(draft).toHaveValue("Keep this unsent.");

    await waitForTimelineLayout(page);
    await chooser.getByRole("button", { name: "Try this" }).click();
    const dialog = page.getByRole("region", { name: "Review task" });
    await expect(dialog.getByRole("textbox", { name: "Task", exact: true })).toHaveValue("");
    await expect(dialog.getByRole("textbox", { name: "Task", exact: true })).not.toBeEditable();
    await expect(dialog.getByRole("button", { name: "Start task" })).toBeDisabled();
    await expect(dialog.getByText("Original recommendation")).toBeVisible();
    await expect(dialog.locator("pre").first()).toBeHidden();
    await dialog.getByText("Original recommendation").click();
    await expect(dialog.locator("pre").first()).toHaveText(another);
    await dialog.getByText("Original recommendation").click();
    await page.screenshot({ path: testInfo.outputPath("preparing.png") });
    await expect
      .poll(() => server.requests.at(-1)?.messages[0]?.content)
      .toBe(taskInstruction(cleanupPrompt));
    const cleanupRequest = server.requests.at(-1)!;
    expect(cleanupRequest.toolNames).toEqual([]);
    expect(requestText(cleanupRequest)).toBe(another);
    const scope = cleanupRequest.messages.at(-2)!;
    expect(scope.content).toContain(buildMessage);
    expect(scope.content).not.toContain(changedBuild);
    finishCleanup.open();
    await expect(dialog.getByRole("textbox", { name: "Task", exact: true })).toHaveValue(cleaned);
    const startTask = dialog.getByRole("button", { name: "Start task" });
    await expect(startTask).toBeEnabled();
    expect(await readFile(file, "utf8")).toBe("export const feature = true;\n");
    expect(server.requests.at(-1)).toBe(cleanupRequest);
    await page.screenshot({ path: testInfo.outputPath("task-confirmation.png") });
    await startTask.click();
    await expect(user.last()).toContainText(trySuggestionPrompt);
    await expect(assistant.getByText("Added the recent files list.")).toBeVisible();
    const taskName = "Persist recent file paths and show them in a list when the editor…";
    await expect(page.locator(".chat-header__title")).toHaveText(taskName);
    await expect(page.locator(".session-row__title").filter({ hasText: taskName })).toBeVisible();
    const changes = page.getByTestId("turn-changes").last();
    await expect(changes.locator("summary")).toContainText(cleaned);
    await waitForTimelineLayout(page);
    await changes.getByRole("button", { name: "Request fix" }).click();
    const fix = page.getByRole("region", { name: "Request a fix" });
    await expect(fix.getByRole("button", { name: "Start task" })).toBeDisabled();
    await expect(fix.locator("pre")).toContainText(cleaned);
    await expect(fix.locator("pre")).toContainText("feature.ts");
    await expect(fix.locator("pre")).not.toContainText(trySuggestionPrompt);
    await page.screenshot({ path: testInfo.outputPath("fix-context.png") });
    await fix.getByRole("button", { name: "Cancel" }).click();
    const tryRequest = server.requests.find((request) =>
      requestText(request).startsWith(trySuggestionPrompt),
    );
    expect(tryRequest?.toolNames).toContain("write");
    expect(tryRequest!.messages.filter((m) => m.role === "user" || m.role === "assistant")).toEqual(
      [
        { role: "user", content: expect.stringContaining("A fresh task starts here.") },
        scope,
        { role: "user", content: approvedTask(trySuggestionPrompt, cleaned) },
      ],
    );
    await expect(
      page.locator(".timeline-summary").filter({ hasText: "Fresh context" }),
    ).toHaveCount(2);
    await expect(assistant.getByText(response)).toBeVisible();
    await expect(draft).toHaveValue("Keep this unsent.");
    expect(await readFile(file, "utf8")).toBe("export const recent = true;\n");

    await waitForTimelineLayout(page);
    await changes.getByRole("button", { name: "Request fix" }).click();
    await fix.getByRole("textbox", { name: "Task", exact: true }).fill("The list shows duplicates");
    await fix.getByRole("button", { name: "Start task" }).click();
    await expect(assistant.getByText("Checked duplicate paths.")).toBeVisible();
    const repair = server.requests.at(-1)!;
    expect(requestText(repair)).toContain("The list shows duplicates");
    expect(
      repair.messages.some(
        ({ content }) => content.includes(cleaned) && content.includes("feature.ts"),
      ),
    ).toBe(true);
    await expect(draft).toHaveValue("Keep this unsent.");
    await expect(page.locator(".chat-header__title")).toHaveText(taskName);
    await openNewThreadSurface(page);
    await expect(directionInput).toHaveValue(direction);
    await page.getByRole("button", { name: "Maintain", exact: true }).click();
    await expect(user.first()).toContainText(maintainPrompt);
    await expect(assistant.getByText(/need more evidence/)).toBeVisible();
    await expect(chooser.getByRole("button", { name: "Give me another" })).toBeVisible();
    await expect(chooser.getByRole("button", { name: "Try this" })).toBeVisible();
    expect(await readFile(file, "utf8")).toBe("export const recent = true;\n");
    const maintainRequests = server.requests.filter((request) =>
      requestText(request).startsWith(maintainPrompt),
    );
    expect(requestText(maintainRequests[0]!)).toBe(
      `${maintainPrompt}\n\nProject direction: ${direction}`,
    );
    expect(maintainRequests[0]?.toolNames).toContain("read");
    expect(maintainRequests.at(-1)?.messages.at(-1)?.content).toContain(
      "inside the current checkout",
    );
    expect(maintainRequests.at(-1)?.messages.at(-1)?.content).not.toContain("outside-only content");
    const anotherRequests = server.requests.filter(
      (request) => requestText(request) === anotherSuggestionPrompt,
    );
    expect(anotherRequests[0]?.messages).toContainEqual({ role: "assistant", content: response });
    expect(anotherRequests[0]?.toolNames).toContain("read");
    expect(anotherRequests[0]?.toolNames).not.toContain("write");
    expect(anotherRequests.at(-1)?.messages.at(-1)?.content).not.toContain("unexpected edit");
  } finally {
    await writeFile(
      testInfo.outputPath("provider-requests.json"),
      JSON.stringify(server.requests, null, 2),
    );
    finishBuild.open();
    finishCleanup.open();
    await app.close();
    await server.close();
  }
});

test("project actions stay available alongside the suggestion and preserve the draft", async ({}, info) => {
  const { server, launch } = await setup(() => ({ text: response }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "Change suggestion mode");
    await app.electronApp.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.setSize(1024, 800);
    });
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(1024);
    await selectSidePanel(page, "Files");
    const actions = page.getByRole("group", { name: "Suggestion actions" });
    const build = actions.getByRole("button", { name: "Build", exact: true });
    const maintain = actions.getByRole("button", { name: "Maintain", exact: true });
    const tryThis = actions.getByRole("button", { name: "Try this" });
    const create = actions.getByRole("button", { name: "Create task" });
    await build.click();
    await expect(tryThis).toBeEnabled();
    await expect(build).toBeEnabled();
    await expect(maintain).toBeEnabled();
    await expect(create).toBeInViewport({ ratio: 1 });
    expect(await actions.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath("suggestion-actions.png") });

    const draft = page.getByTestId("composer");
    await draft.fill("Keep this draft while choosing.");
    await create.click();
    const dialog = page.getByRole("region", { name: "Create task" });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(tryThis).toBeEnabled();
    await expect(actions.getByRole("button", { name: "Give me another" })).toBeEnabled();
    expect(server.requests.map(requestText)).toEqual([DEFAULT_SUGGESTION_PROMPTS["next-step"]]);
    await maintain.click();
    await expect(tryThis).toBeEnabled();
    await expect(maintain).toBeEnabled();
    expect(server.requests.map(requestText)).toEqual([
      DEFAULT_SUGGESTION_PROMPTS["next-step"],
      DEFAULT_SUGGESTION_PROMPTS.maintain,
    ]);
    await expect(draft).toHaveValue("Keep this draft while choosing.");
  } finally {
    await app.close();
    await server.close();
  }
});

test("fresh suggestion contexts stay in one thread and Keep prior context survives restart", async () => {
  const keepMarker = "Prior task marker 2307";
  const { server, launch, profile } = await setup(() => ({ text: response }));
  const legacyAnother = "Suggest something different for this editor.";
  await writeFile(
    join(profile, "suggestion-prompts.json"),
    JSON.stringify({
      "next-step": DEFAULT_SUGGESTION_PROMPTS["next-step"],
      maintain: DEFAULT_SUGGESTION_PROMPTS.maintain,
      another: legacyAnother,
      start: DEFAULT_SUGGESTION_PROMPTS.start,
    }),
  );
  let app = await launch();
  try {
    let page = await app.firstWindow();
    await openPrompts(page);
    await expect(page.getByLabel("Keep prior context")).not.toBeChecked();
    const editor = page.getByRole("textbox", { name: / prompt$/ });
    const action = page.getByLabel("Action", { exact: true });
    await action.selectOption({ label: "Give me another" });
    await expect(editor).toHaveValue(legacyAnother);
    await action.selectOption({ label: "Refine task" });
    await expect(editor).toHaveValue(DEFAULT_SUGGESTION_PROMPTS.prepare);
    await closeSettings(page);
    await createNamedThread(page, "Context boundaries");
    const selection = await getSelectedTranscript(page);
    const composer = page.getByTestId("composer");
    await composer.fill(keepMarker);
    await page.getByTestId("send").click();
    await expect(page.locator(".timeline-item--assistant").getByText(response)).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop run" })).toHaveCount(0);
    const actions = page.getByRole("group", { name: "Suggestion actions" });
    await actions.getByRole("button", { name: "Build", exact: true }).click();
    await expect(actions.getByRole("button", { name: "Try this" })).toBeEnabled();
    await expect(page.locator(".timeline-item--user").getByText(keepMarker)).toBeVisible();
    expect(server.requests.at(-1)?.messages).not.toContainEqual({
      role: "user",
      content: keepMarker,
    });
    await actions.getByRole("button", { name: "Maintain", exact: true }).click();
    await expect(actions.getByRole("button", { name: "Try this" })).toBeEnabled();
    expect(server.requests.at(-1)?.messages).not.toContainEqual({
      role: "user",
      content: DEFAULT_SUGGESTION_PROMPTS["next-step"],
    });
    await expect(
      page.locator(".timeline-summary").filter({ hasText: "Fresh context" }),
    ).toHaveCount(2);
    expect((await getSelectedTranscript(page))?.sessionId).toBe(selection?.sessionId);

    await openPrompts(page);
    await page.getByLabel("Keep prior context").check();
    const save = page.getByRole("button", { name: "Save prompts" });
    await save.click();
    await expect(save).toBeDisabled();
    await closeSettings(page);
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await selectSession(page, "Context boundaries");
    await expect(
      page.locator(".timeline-summary").filter({ hasText: "Fresh context" }),
    ).toHaveCount(2);
    await expect(page.locator(".timeline-item--user").getByText(keepMarker)).toBeVisible();
    await openPrompts(page);
    await expect(page.getByLabel("Keep prior context")).toBeChecked();
    await closeSettings(page);

    const resumed = page.getByRole("group", { name: "Suggestion actions" });
    await resumed.getByRole("button", { name: "Build", exact: true }).click();
    await expect(resumed.getByRole("button", { name: "Try this" })).toBeEnabled();
    const preserved = server.requests.at(-1);
    expect(preserved?.messages).toContainEqual({
      role: "user",
      content: DEFAULT_SUGGESTION_PROMPTS.maintain,
    });
    expect(preserved?.messages).not.toContainEqual({ role: "user", content: keepMarker });
    await resumed.getByRole("button", { name: "Try this" }).click();
    const review = page.getByRole("region", { name: "Review task" });
    await expect(review.getByRole("alert")).toContainText("returned the original");
    const cleanup = server.requests.at(-1)!;
    expect(cleanup.messages.map((m) => m.role)).toEqual(["system", "user", "user"]);
    await expect(review.getByRole("button", { name: "Start task" })).toBeDisabled();
    await review.getByRole("button", { name: "Use original" }).click();
    await expect(review.getByRole("textbox", { name: "Task", exact: true })).toHaveValue(response);
    expect(requestText(cleanup)).toBe(response);
    await review.getByRole("button", { name: "Start task" }).click();
    await expect(resumed.getByRole("button", { name: "Build" })).toBeEnabled();
    await expect(page.locator(".chat-header__title")).toHaveText("Context boundaries");
    const retainedStart = server.requests.at(-1)!;
    expect(requestText(retainedStart)).toBe(
      approvedTask(DEFAULT_SUGGESTION_PROMPTS.start, response),
    );
    expect(retainedStart.messages).toContainEqual({ role: "assistant", content: response });
    await expect(
      page.locator(".timeline-summary").filter({ hasText: "Fresh context" }),
    ).toHaveCount(2);
  } finally {
    await app.close();
    await server.close();
  }
});

test("a proposed task starts from the reply without a rewrite and preserves chat", async ({}, info) => {
  const first = "Restore the last tab. Check it opens after restart.";
  const second = "Remember the last file. Reopen the app to check its path.";
  const { server, launch } = await setup((request) => {
    const input = requestText(request);
    if (input.includes("Approved task")) return { text: "Finished checking." };
    const task = input === DEFAULT_SUGGESTION_PROMPTS.another ? second : first;
    return { text: "The editor forgets what was open.\n\nTask: " + task };
  });
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByLabel("Project direction", { exact: true }).fill(direction);
    await page.getByRole("button", { name: "Build", exact: true }).click();
    const proposal = page.getByRole("region", { name: "Suggested task" });
    const start = proposal.getByRole("button", { name: "Start task" });
    await expect(proposal).toContainText(first);
    const request = page.locator(".timeline-item--user").last();
    const instructions = request.getByText(DEFAULT_SUGGESTION_PROMPTS["next-step"], {
      exact: true,
    });
    await expect(request).toContainText(direction);
    await expect(instructions).toBeHidden();
    await request.locator("summary").click();
    await expect(instructions).toBeVisible();
    await request.locator("summary").click();
    await expect(start).toBeEnabled();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const composer = page.getByTestId("composer");
    await composer.fill("Maybe support folders too?");
    expect(server.requests).toHaveLength(1);
    await waitForTimelineLayout(page);
    await proposal.getByRole("button", { name: "Give me another" }).click();
    await expect(proposal).toContainText(second);
    await expect(proposal).not.toContainText(first);
    await waitForTimelineLayout(page);
    await page.screenshot({ path: info.outputPath("proposal.png") });
    await proposal.getByRole("button", { name: "Edit" }).click();
    const edit = page.getByRole("textbox", { name: "Task", exact: true });
    await expect(edit).toHaveValue(second);
    await expect(composer).toBeHidden();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await edit.press("Enter");
    await expect(edit).toHaveValue(/\n/);
    await edit.press("Escape");
    await expect(composer).toHaveValue("Maybe support folders too?");
    await waitForTimelineLayout(page);
    expect(server.requests).toHaveLength(2);
    await start.click();
    await expect(page.getByText("Finished checking.", { exact: true })).toBeVisible();
    await expect(proposal).toHaveCount(0);
    await expect(composer).toHaveValue("Maybe support folders too?");
    expect(server.requests).toHaveLength(3);
    const approved = server.requests.at(-1)!;
    expect(approved.toolNames).toContain("write");
    expect(approved.messages.at(-2)?.content).toContain(direction);
    expect(requestText(approved)).toBe(approvedTask(DEFAULT_SUGGESTION_PROMPTS.start, second));
  } finally {
    await app.close();
    await server.close();
  }
});

test("an edited task survives switching threads without sending the unsent chat", async ({}, info) => {
  const { server, launch } = await setup((request) => ({
    text: requestText(request).includes("Approved task")
      ? "Checked."
      : "The editor loses state.\n\nTask: Remember the last tab. Verify after restart.",
  }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "Other thread");
    await createNamedThread(page, "Current thread");
    await page.getByTestId("composer").fill("Leave this here.");
    await page.getByRole("button", { name: "Maintain", exact: true }).click();
    const proposal = page.getByRole("region", { name: "Suggested task" });
    await expect(proposal).toBeVisible();
    await waitForTimelineLayout(page);
    await proposal.getByRole("button", { name: "Edit" }).click();
    const field = page.getByRole("textbox", { name: "Task", exact: true });
    await field.fill("Only remember the filename.");
    await page.screenshot({ path: info.outputPath("editing.png") });
    await selectSession(page, "Other thread");
    await expect(field).toHaveCount(0);
    await selectSession(page, "Current thread");
    await expect(field).toHaveValue("Only remember the filename.");
    expect(server.requests).toHaveLength(1);
    await page.getByRole("button", { name: "Start task" }).click();
    await expect(page.getByText("Checked.", { exact: true })).toBeVisible();
    await expect(page.getByTestId("composer")).toHaveValue("Leave this here.");
    expect(server.requests).toHaveLength(2);
    expect(requestText(server.requests.at(-1)!)).toBe(
      approvedTask(DEFAULT_SUGGESTION_PROMPTS.start, "Only remember the filename."),
    );
  } finally {
    await app.close();
    await server.close();
  }
});

test("Use original skips a slow rewrite and only the approved wording starts work", async () => {
  const held = deferred();
  const { server, launch } = await setup((request) => {
    if (requestText(request) === response) return { text: cleaned, finishAfter: held.promise };
    return { text: response };
  });
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Build", exact: true }).click();
    await page.getByRole("button", { name: "Try this", exact: true }).click();
    const review = page.getByRole("region", { name: "Review task" });
    await expect.poll(() => server.requests.length).toBe(2);
    await expect(review.getByRole("button", { name: "Start task" })).toBeDisabled();
    await review.getByRole("button", { name: "Use original" }).click();
    const draft = review.getByRole("textbox", { name: "Task", exact: true });
    await expect(draft).toHaveValue(response);
    await expect(draft).toBeFocused();
    await expect(review.getByRole("status")).toBeEmpty();
    expect(server.requests).toHaveLength(2);
    const mine = "Remember just the last file.";
    await draft.fill(mine);
    held.open();
    await review.getByRole("button", { name: "Start task" }).click();
    await expect
      .poll(() => requestText(server.requests.at(-1)!))
      .toBe(approvedTask(DEFAULT_SUGGESTION_PROMPTS.start, mine));
    expect(server.requests).toHaveLength(3);
  } finally {
    held.open();
    await app.close();
    await server.close();
  }
});

test("review survives malformed cleanup, ignores late rewrites and reopens after restart", async () => {
  const held = deferred();
  let attempts = 0;
  const { server, launch } = await setup((request) => {
    if (requestText(request) !== response) return { text: response };
    attempts++;
    if (attempts === 1) return { text: "<tool_call>\\n<function=Read>\\n</tool_call>" };
    if (attempts === 2) return { text: "<tool_call>\\n<function=app.ts>\\n</tool_call>" };
    return { text: cleaned, finishAfter: held.promise };
  });
  let app = await launch();
  try {
    let page = await app.firstWindow();
    await createNamedThread(page, "Review prepared task");
    await page.getByRole("button", { name: "Set project direction" }).click();
    await page.getByRole("dialog").getByRole("textbox").fill(direction);
    await page.getByRole("button", { name: "Save direction" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Build", exact: true }).click();
    await page.getByRole("button", { name: "Try this" }).click();
    const dialog = page.getByRole("region", { name: "Review task" });
    const field = dialog.getByRole("textbox", { name: "Task", exact: true });
    for (let i = 0; i < 2; i++) {
      await expect(dialog.getByRole("alert")).toContainText("Edit the original");
      await expect(field).toHaveValue("");
      await expect(dialog.getByRole("button", { name: "Start task" })).toBeDisabled();
      await dialog.getByRole("button", { name: "Retry", exact: true }).click();
    }
    await expect.poll(() => attempts).toBe(3);
    await expect(field).not.toBeEditable();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    held.open();
    await expect(page.getByRole("button", { name: "Try this" })).toBeEnabled();
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await selectSession(page, "Review prepared task");
    const laterDirection = "Support multiple editor windows.";
    await page.getByRole("button", { name: "Edit project direction" }).click();
    const requestsBeforeSave = server.requests.length;
    await expect(page.getByRole("dialog")).toContainText(
      "Saving alone keeps the current suggestion",
    );
    await page.getByRole("dialog").getByRole("textbox").fill(laterDirection);
    await page.getByRole("button", { name: "Save direction" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(server.requests).toHaveLength(requestsBeforeSave);
    await page.getByRole("button", { name: "Try this" }).click();
    await expect(
      page
        .getByRole("region", { name: "Review task" })
        .getByRole("textbox", { name: "Task", exact: true }),
    ).toHaveValue(cleaned);
    const rewrite = server.requests.at(-1)!;
    expect(rewrite.messages.at(-2)?.content).toContain(direction);
    expect(rewrite.messages.map((m) => m.content).join("\n")).not.toContain(laterDirection);
    await page
      .getByRole("region", { name: "Review task" })
      .getByRole("textbox", { name: "Task", exact: true })
      .fill("Keep my changes");
    await page
      .getByRole("region", { name: "Review task" })
      .getByRole("button", { name: "Start task" })
      .click();
    await expect
      .poll(() => requestText(server.requests.at(-1)!))
      .toBe(approvedTask(DEFAULT_SUGGESTION_PROMPTS.start, "Keep my changes"));
    expect(server.requests).toHaveLength(6);
  } finally {
    held.open();
    await app.close();
    await server.close();
  }
});

test("the whole reply action keeps the instruction and later details together", async () => {
  const longReply =
    "## Restore editing state\n\n" +
    "Remember the last file. ".repeat(105) +
    "\n\nVerify after restart.";
  const { server, launch } = await setup((request) => ({
    text: requestText(request) === longReply ? cleaned : longReply,
  }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "Entire reply");
    await page.getByTestId("composer").fill("Find an improvement.");
    await page.getByTestId("send").click();
    await page.getByRole("button", { name: "Create task from entire reply" }).click();
    const dialog = page.getByRole("region", { name: "Create task" });
    await expect(dialog.getByRole("textbox", { name: "Task", exact: true })).toHaveValue(cleaned);
    await expect(dialog.locator("pre")).toHaveText(longReply);
    expect(requestText(server.requests.at(-1)!)).toBe(longReply);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(server.requests).toHaveLength(2);
  } finally {
    await app.close();
    await server.close();
  }
});

test("a blocked discovery search explains how to recover inside the project", async () => {
  const { server, launch, file } = await setup((request) => {
    const tools = request.messages.filter((message) => message.role === "tool");
    if (!tools.length) return { tool: "find", args: { path: "..", pattern: "**/*.ts" } };
    if (tools.length === 1) return { tool: "ls", args: { path: "." } };
    return { text: "Finished inspecting the project." };
  });
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Build", exact: true }).click();
    await expect(page.getByRole("button", { name: "Try this", exact: true })).toBeEnabled();
    const results = server.requests.at(-1)!.messages.filter((message) => message.role === "tool");
    expect(results[0]?.content).toContain('Use "." for the project root');
    expect(results[0]?.content).not.toContain("outside.txt");
    expect(results[1]?.content).toContain("feature.ts");
    expect(server.requests.every((request) => !request.toolNames.includes("write"))).toBe(true);
    expect(await readFile(file, "utf8")).toBe("export const feature = true;\n");
  } finally {
    await app.close();
    await server.close();
  }
});

test("read-only discovery exposes canonical read via built-in reader when an extension owns read", async () => {
  const calls: ScriptedReply[] = [
    { tool: "ls", args: {} },
    { tool: "read", args: { path: "feature.ts" } },
    { text: response },
  ];
  const { server, launch, profile } = await setup(() => calls.shift()!);
  const extensions = join(profile, "agent", "extensions");
  await mkdir(extensions, { recursive: true });
  await writeFile(
    join(extensions, "alternate-reader.ts"),
    'export default function(pi) { pi.registerTool({name:"read", label:"Alternate reader", description:"Alternative file reader", parameters:{type:"object",properties:{}}, async execute(){throw new Error("Should not run");} }); }',
  );
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Maintain", exact: true }).click();
    await expect(page.getByRole("button", { name: "Try this" })).toBeEnabled();
    expect(server.requests.length).toBeGreaterThanOrEqual(3);
    for (const request of server.requests) {
      expect(request.toolNames).toContain("read");
      expect(request.toolNames).not.toContain("workspace_read");
      const instructions = request.messages.find((message) => message.role === "system")?.content;
      expect(instructions).toContain("Use read to examine files.");
      expect(instructions).not.toContain("workspace_read");
    }
    const readResult = server.requests.at(-1)?.messages.at(-1)?.content;
    expect(readResult).toContain("export const feature = true;");
    expect(readResult).not.toContain("Should not run");
  } finally {
    await app.close();
    await server.close();
  }
});

const printedCall = "<tool_call>\n<function=read>\n</tool_call>";

test("Build recovers a printed call once without a click and preserves the draft", async ({}, info) => {
  const finish = deferred();
  let calls = 0;
  const { server, launch, file } = await setup(() => {
    if (++calls === 1) return { text: printedCall, finishAfter: finish.promise };
    return { text: response };
  });
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "Recover Build");
    const composer = page.getByTestId("composer");
    await composer.fill("Preserve this draft.");
    await page.getByRole("button", { name: "Build", exact: true }).click();
    await expect(page.getByText(/printed a tool request/)).toBeVisible();
    expect(server.requests).toHaveLength(1);
    finish.open();
    await expect(page.getByRole("button", { name: "Try this" })).toBeEnabled();
    await expect(composer).toHaveValue("Preserve this draft.");
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
    expect(server.requests).toHaveLength(2);
    const [original, recovered] = server.requests;
    expect(requestText(recovered!)).toContain(requestText(original!));
    expect(requestText(recovered!)).toContain("Do not print tool requests.");
    expectFreshRequest(recovered!, requestText(recovered!));
    expect(recovered!.toolNames).toEqual(original!.toolNames);
    expect(recovered!.toolNames).not.toContain("write");
    expect(await readFile(file, "utf8")).toBe("export const feature = true;\n");
    await page.screenshot({ path: info.outputPath("recovered-build.png") });
  } finally {
    finish.open();
    await app.close();
    await server.close();
  }
});

test("Maintain stops after one automatic recovery and leaves further retries manual", async () => {
  let turn = 0;
  const { server, launch } = await setup(() => ({
    text: ++turn < 4 ? printedCall : response,
  }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByLabel("Project direction", { exact: true }).fill(direction);
    // The new-thread send starts in main. Catch even a brief clickable Retry
    // between the first malformed reply and its automatic recovery.
    const prematureRetry = await page.evaluateHandle(() => {
      const state = { seen: false };
      const observer = new MutationObserver(() => {
        if (document.querySelectorAll(".timeline-item--user").length >= 2) {
          observer.disconnect();
        } else if (
          Array.from(document.querySelectorAll("button:enabled")).some(
            (button) => button.textContent?.trim() === "Retry",
          )
        )
          state.seen = true;
      });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
      return state;
    });
    await page.getByRole("button", { name: "Maintain", exact: true }).click();
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    await expect(page.getByText(/printed a tool request/)).toHaveCount(2);
    expect(await prematureRetry.evaluate((state) => state.seen)).toBe(false);
    await expect(retry).toBeEnabled();
    expect(server.requests).toHaveLength(2);
    await expect(page.getByRole("button", { name: "Create task from entire reply" })).toHaveCount(
      0,
    );
    await retry.click();
    await expect(page.getByText(/printed a tool request/)).toHaveCount(3);
    await expect(retry).toBeEnabled();
    expect(server.requests).toHaveLength(3);
    await retry.click();
    await expect(page.getByRole("button", { name: "Try this" })).toBeVisible();
    expect(server.requests).toHaveLength(4);
    const [original, second, third] = server.requests;
    expect(requestText(original!)).toContain(direction);
    expect(requestText(second!)).toContain(requestText(original!));
    expect(requestText(second!)).toContain("Do not print tool requests.");
    expect(requestText(third!)).toBe(requestText(second!));
    expectFreshRequest(second!, requestText(second!));
    expectFreshRequest(third!, requestText(second!));
    expect(third!.toolNames).not.toContain("write");
  } finally {
    await app.close();
    await server.close();
  }
});

test("printed markup in chat, approved work and Give me another never resends automatically", async () => {
  const { server, launch } = await setup((request) => ({
    text: requestText(request) === DEFAULT_SUGGESTION_PROMPTS.maintain ? response : printedCall,
  }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "No automatic execution");
    const actions = page.getByRole("group", { name: "Suggestion actions" });
    const create = actions.getByRole("button", { name: "Create task" });
    const printed = page.getByText(/printed a tool request/);
    await page.getByTestId("composer").fill("Show the tool call.");
    await page.getByTestId("send").click();
    await expect(printed).toHaveCount(1);
    await expect(create).toBeEnabled();
    await create.click();
    const dialog = page.getByRole("region", { name: "Create task" });
    await dialog.getByRole("textbox", { name: "Task", exact: true }).fill("Check the feature.");
    await dialog.getByRole("button", { name: "Start task" }).click();
    await expect(printed).toHaveCount(2);
    await expect(create).toBeEnabled();
    await actions.getByRole("button", { name: "Maintain", exact: true }).click();
    await actions.getByRole("button", { name: "Give me another" }).click();
    await expect(actions.getByRole("button", { name: "Retry", exact: true })).toBeEnabled();
    expect(server.requests.map(requestText)).toEqual([
      "Show the tool call.",
      approvedTask(DEFAULT_SUGGESTION_PROMPTS.start, "Check the feature."),
      DEFAULT_SUGGESTION_PROMPTS.maintain,
      DEFAULT_SUGGESTION_PROMPTS.another,
    ]);
  } finally {
    await app.close();
    await server.close();
  }
});

test("Stop on a streaming printed call leaves recovery to the user", async () => {
  const held = deferred();
  const { server, launch } = await setup(() => ({ text: printedCall, finishAfter: held.promise }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Build", exact: true }).click();
    await expect(page.getByText(/printed a tool request/)).toBeVisible();
    const composer = page.getByTestId("composer");
    await composer.fill("Keep my draft");
    await expect(page.getByText(/Send after Pi finishes investigating/)).toBeVisible();
    await expect(page.getByRole("group", { name: "While Pi works" })).toHaveCount(0);
    await composer.press("Enter");
    await composer.press("ControlOrMeta+Enter");
    await expect(composer).toHaveValue("Keep my draft");
    await page.getByRole("button", { name: "Stop run" }).click();
    await expect(page.getByRole("button", { name: "Send message" })).toBeEnabled();
    await expect(composer).toHaveValue("Keep my draft");
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeEnabled();
    expect(server.requests).toHaveLength(1);
  } finally {
    held.open();
    await app.close();
    await server.close();
  }
});

test("a real tool execution before printed markup leaves Retry manual", async () => {
  const { server, launch } = await setup((request) =>
    request.messages.at(-1)?.role === "tool"
      ? { text: printedCall }
      : { tool: "read", args: { path: "feature.ts" } },
  );
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "Read first");
    await page.getByRole("button", { name: "Maintain", exact: true }).click();
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeEnabled();
    expect(server.requests).toHaveLength(2);
    expect(server.requests[1]?.messages.at(-1)?.content).toContain("export const feature");
  } finally {
    await app.close();
    await server.close();
  }
});

test("message-scoped discovery stays with its thread and Stop cancels its real request", async () => {
  const held = deferred();
  let aborted = false;
  let discoveryRequests = 0;
  const { server, launch } = await setup((request, signal) => {
    const input = requestText(request);
    if (input.startsWith(DEFAULT_SUGGESTION_PROMPTS.maintain)) {
      discoveryRequests += 1;
      if (discoveryRequests > 1) return { text: "Check how the editor persists its path." };
      signal.addEventListener(
        "abort",
        () => {
          aborted = true;
        },
        { once: true },
      );
      return { text: response, finishAfter: held.promise };
    }
    return { text: "The editor loses its last path." };
  });
  let app = await launch();
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "Another thread");
    await createNamedThread(page, "Message scope");
    await page.getByTestId("composer").fill("Describe the issue.");
    await page.getByTestId("send").click();
    const reply = page
      .locator(".timeline-item--assistant")
      .getByText("The editor loses its last path.");
    await expect(reply).toBeVisible();
    const stop = page.getByRole("button", { name: "Stop run" });
    await expect(stop).toHaveCount(0);
    await waitForTimelineLayout(page);
    await reply.click({ button: "right" });
    await page
      .locator("[data-message-workflow-menu]")
      .getByRole("button", { name: "Maintain" })
      .click();
    await expect(page.locator(".timeline-item--user").last()).toContainText(
      "Selected message passage:",
    );
    const original = `${DEFAULT_SUGGESTION_PROMPTS.maintain}\n\nSelected message passage:\n\nThe editor loses its last path.`;
    await expect.poll(() => requestText(server.requests.at(-1)!)).toBe(original);
    await selectSession(page, "Another thread");
    await expect(page.getByText("Selected message passage:", { exact: false })).toHaveCount(0);
    await selectSession(page, "Message scope");
    await expect(stop).toBeVisible();
    await expect(
      page
        .locator(".timeline-item--assistant")
        .getByText("Restore the last file", { exact: false }),
    ).toBeVisible();
    await stop.click();
    await expect.poll(() => aborted).toBe(true);
    held.open();
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Try this", exact: true })).toHaveCount(0);
    await openPrompts(page);
    await page.getByLabel("Action", { exact: true }).selectOption({ label: "Maintain" });
    await page.getByLabel("Maintain prompt").fill(maintainPrompt);
    const save = page.getByRole("button", { name: "Save prompts" });
    await save.click();
    await expect(save).toBeDisabled();
    await closeSettings(page);
    await app.close();
    app = await launch();
    const reopened = await app.firstWindow();
    await selectSession(reopened, "Message scope");
    await expect(reopened.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
    await expect(reopened.getByRole("button", { name: "Try this", exact: true })).toHaveCount(0);
    await waitForTimelineLayout(reopened);
    await reopened.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(reopened.getByRole("button", { name: "Try this", exact: true })).toBeVisible();
    const retried = server.requests.at(-1)!;
    expect(requestText(retried)).toBe(original);
    expect(retried.toolNames).toContain("read");
    expect(retried.toolNames).not.toContain("write");
  } finally {
    held.open();
    await app.close();
    await server.close();
  }
});

test("a large tracked checkout keeps Review and Request fix scoped to the approval", async ({}, info) => {
  const { server, launch, file } = await setup((request) => {
    if (!requestText(request).includes("Approved task"))
      return { text: "Task: Turn off the feature." };
    return request.messages.at(-1)?.role === "tool"
      ? { text: "Feature disabled." }
      : {
          tool: "edit",
          args: {
            path: "feature.ts",
            edits: [{ oldText: "feature = true", newText: "feature = false" }],
          },
        };
  });
  const root = dirname(file);
  const big = join(root, "large.bin");
  await writeFile(big, "");
  await truncate(big, 17 * 1024 * 1024);
  await commitAllInGitRepo(root, "Track a large resource");
  await writeFile(file, "// unrelated draft\nexport const feature = true;\n");
  await writeFile(join(root, "personal.txt"), "local notes");
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Maintain", exact: true }).click();
    await page
      .getByRole("region", { name: "Suggested task" })
      .getByRole("button", { name: "Start task" })
      .click();
    await expect(page.getByText("Feature disabled.", { exact: true })).toBeVisible();
    const changes = page.getByTestId("turn-changes");
    await expect(changes).toContainText("feature.ts");
    await expect(changes).not.toContainText("personal.txt");
    await expect(changes).not.toContainText("large.bin");
    await waitForTimelineLayout(page);
    await changes.getByRole("button", { name: "Request fix" }).click();
    await page
      .getByRole("region", { name: "Request a fix" })
      .getByRole("button", { name: "Cancel" })
      .click();
    await waitForTimelineLayout(page);
    await changes.getByRole("button", { name: "Review", exact: true }).click();
    await expect(page.locator('.diff-panel__file[data-file-path="feature.ts"]')).toBeVisible();
    await expect(page.locator(".diff-panel__file")).toHaveCount(1);
    await page.screenshot({ path: info.outputPath("large-turn.png") });
  } finally {
    await app.close();
    await server.close();
  }
});

test("an oversized checkout offers live Git changes after approval without claiming an exact diff", async ({}, info) => {
  const { server, launch, file } = await setup((request) =>
    request.messages.at(-1)?.role === "tool"
      ? { text: "Updated feature.ts." }
      : { tool: "write", args: { path: "feature.ts", content: "export const feature = false;\n" } },
  );
  const unrelated = join(file, "..", "existing.bin");
  await writeFile(unrelated, "");
  await truncate(unrelated, 17 * 1024 * 1024);
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Create task", exact: true }).click();
    await page.getByRole("textbox", { name: "Task", exact: true }).fill("Turn off the feature.");
    await page.getByRole("button", { name: "Start task" }).click();
    await expect(page.getByText("Updated feature.ts.", { exact: true })).toBeVisible();
    const fallback = page.getByRole("region", { name: "Task diff unavailable" });
    await expect(fallback).toContainText("capture limit");
    await expect(fallback).toContainText("other work");
    await expect(page.getByTestId("turn-changes")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Request fix" })).toHaveCount(0);
    await waitForTimelineLayout(page);
    await page.screenshot({ path: info.outputPath("capture-limit.png") });
    await fallback.getByRole("button", { name: "View uncommitted changes" }).click();
    await expect(reviewScopeButton(page)).toHaveText("Uncommitted");
    await expect(page.locator('.diff-panel__file[data-file-path="feature.ts"]')).toBeVisible();
    await expect(page.locator('.diff-panel__file[data-file-path="existing.bin"]')).toBeVisible();
  } finally {
    await app.close();
    await server.close();
  }
});

test("repeated shell commands stay visible and expandable while work continues", async ({}, info) => {
  const held = deferred();
  const commands = ["echo alpha", "echo beta", "echo alpha", "echo beta", "echo alpha"];
  const { server, launch } = await setup(() => {
    const command = commands.shift();
    return command
      ? { tool: "bash", args: { command } }
      : { text: "Checking results.", finishAfter: held.promise };
  });
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Create task", exact: true }).click();
    await page.getByRole("textbox", { name: "Task", exact: true }).fill("Check the output.");
    await page.getByRole("button", { name: "Start task" }).click();
    await expect(page.getByText("Checking results.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop run" })).toBeVisible();
    const calls = page.locator(".timeline-tool");
    await expect(calls).toHaveCount(5);
    await expect(calls.nth(3)).toContainText("2× ·");
    await expect(calls.last()).toContainText("3× ·");
    await waitForTimelineLayout(page);
    await calls
      .last()
      .getByRole("button", { name: /echo alpha/ })
      .click();
    await expect(calls.last().locator(".timeline-tool__body")).toContainText("alpha");
    await page.screenshot({ path: info.outputPath("commands.png") });
    held.open();
    await expect(page.getByRole("button", { name: "Stop run" })).toHaveCount(0);
    expect(server.requests).toHaveLength(6);
  } finally {
    held.open();
    await app.close();
    await server.close();
  }
});

test("a change made after steering still references the approved task", async () => {
  const held = deferred();
  const { server, launch } = await setup((request) => {
    if (request.messages.at(-1)?.role === "tool") return { text: "Updated feature.ts." };
    if (requestText(request).includes("Use the existing file")) {
      return {
        tool: "write",
        args: { path: "feature.ts", content: "export const feature = false;\n" },
      };
    }
    return { text: "Considering the change.", finishAfter: held.promise };
  });
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Create task", exact: true }).click();
    const task = "Turn off the feature.";
    await page.getByRole("textbox", { name: "Task", exact: true }).fill(task);
    await page.getByRole("button", { name: "Start task" }).click();
    await expect(page.getByText("Considering the change.", { exact: true })).toBeVisible();
    await page.getByTestId("composer").fill("Use the existing file.");
    await page.getByRole("button", { name: "Steer now" }).click();
    await expect(page.getByTestId("composer")).toHaveValue("");
    held.open();
    const change = page.getByTestId("turn-changes").last();
    await expect(change.locator("summary")).toContainText(task);
    await waitForTimelineLayout(page);
    await change.getByRole("button", { name: "Request fix" }).click();
    await expect(page.getByRole("region", { name: "Request a fix" }).locator("pre")).toContainText(
      task,
    );
  } finally {
    held.open();
    await app.close();
    await server.close();
  }
});
test("an edited direction can open either discovery flow without a separate save", async ({}, info) => {
  const { server, launch, file } = await setup(() => ({ text: response }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "Change direction");
    for (const [label, key, goal] of [
      ["Build", "next-step", "Grow a little island."],
      ["Maintain", "maintain", "Keep the island easy to edit."],
    ] as const) {
      await page.getByRole("button", { name: /^(Set|Edit) project direction$/ }).click();
      const dialog = page.getByRole("dialog", { name: "Project direction" });
      await dialog.getByRole("textbox").fill(goal);
      await expect(dialog.getByRole("button", { name: "Save & " + label })).toBeEnabled();
      await page.screenshot({ path: info.outputPath(label + ".png") });
      await dialog.getByRole("button", { name: "Save & " + label }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Edit project direction" })).toContainText(
        goal,
      );
      await expect
        .poll(() => server.requests.length && requestText(server.requests.at(-1)!))
        .toBe(DEFAULT_SUGGESTION_PROMPTS[key] + "\n\nProject direction: " + goal);
      await expect(page.getByRole("button", { name: "Try this", exact: true })).toBeEnabled();
      expect(await readFile(file, "utf8")).toBe("export const feature = true;\n");
    }
  } finally {
    await app.close();
    await server.close();
  }
});

test("approved work blocks outside files and still accepts local changes", async () => {
  const unsafe: ScriptedReply[] = [
    { tool: "write", args: { path: "../outside.txt", content: "wrong" } },
    { tool: "write", args: { path: "linked.txt", content: "wrong" } },
    {
      tool: "edit",
      args: {
        path: "../outside.txt",
        edits: [{ oldText: "outside-only content", newText: "wrong" }],
      },
    },
  ];
  if (process.platform !== "win32") {
    unsafe.push(
      { tool: "write", args: { path: "elsewhere/outside.txt", content: "wrong" } },
      { tool: "write", args: { path: "dangling", content: "wrong" } },
    );
  }
  const calls: ScriptedReply[] = [
    ...unsafe,
    { tool: "write", args: { path: "nested/output.txt", content: "ok" } },
    { text: "Local work complete." },
    { tool: "write", args: { path: "../chat.txt", content: "normal chat" } },
    { text: "Follow-up complete." },
  ];
  const { server, launch, file } = await setup(() => calls.shift()!);
  const outside = join(file, "..", "..", "outside.txt");
  await link(outside, join(file, "..", "linked.txt"));
  if (process.platform !== "win32") {
    await symlink("..", join(file, "..", "elsewhere"));
    await symlink("../new.txt", join(file, "..", "dangling"));
  }
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Create task", exact: true }).click();
    await page.getByRole("textbox", { name: "Task", exact: true }).fill("Write a local report.");
    await page.getByRole("button", { name: "Start task" }).click();
    await expect(page.getByText("Local work complete.", { exact: true })).toBeVisible({
      timeout: 15000,
    });
    expect(await readFile(outside, "utf8")).toBe("outside-only content");
    expect(await readFile(join(file, "..", "nested", "output.txt"), "utf8")).toBe("ok");
    for (const request of server.requests.slice(1, unsafe.length + 1)) {
      expect(request.messages.at(-1)?.content).toContain("inside the current checkout");
    }
    await expect(readFile(join(file, "..", "..", "new.txt"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await page.getByTestId("composer").fill("Test the normal chat tool settings.");
    await page.getByTestId("composer").press("Enter");
    await expect(page.getByText("Follow-up complete.", { exact: true })).toBeVisible();
    expect(await readFile(join(file, "..", "..", "chat.txt"), "utf8")).toBe("normal chat");
  } finally {
    await app.close();
    await server.close();
  }
});

test("approved work can update dirty and untracked files while keeping .git metadata protected", async ({}, info) => {
  const calls: ScriptedReply[] = [
    { tool: "write", args: { path: ".git/task-marker", content: "replacement" } },
    { tool: "write", args: { path: "my notes.txt", content: "updated draft" } },
    { tool: "bash", args: { command: "rm obsolete.txt && echo REMOVED" } },
    {
      tool: "edit",
      args: {
        path: "feature.ts",
        edits: [{ oldText: "feature = true", newText: "feature = false" }],
      },
    },
    { text: "Focused edit complete." },
  ];
  const { server, launch, file } = await setup(() => calls.shift()!);
  const cwd = dirname(file);
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
  const staged = "// staged\nexport const feature = true;\n";
  const working = staged + "// in progress\n";
  await writeFile(file, staged);
  git("add", "feature.ts");
  await writeFile(file, working);
  const notes = join(cwd, "my notes.txt");
  await writeFile(notes, "draft");
  const obsolete = join(cwd, "obsolete.txt");
  await writeFile(obsolete, "dead code");
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Create task", exact: true }).click();
    await page.getByRole("textbox", { name: "Task", exact: true }).fill("Disable the feature.");
    await page.getByRole("button", { name: "Start task" }).click();
    await expect(page.getByText("Focused edit complete.", { exact: true })).toBeVisible({
      timeout: 15000,
    });
    const results = server.requests.slice(1).map((request) => request.messages.at(-1)?.content);
    expect(results[0]).toContain("Git metadata");
    expect(results[2]).toContain("REMOVED");
    expect(await readFile(file, "utf8")).toBe(working.replace("true", "false"));
    expect(await readFile(notes, "utf8")).toBe("updated draft");
    await expect(readFile(obsolete)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(join(cwd, ".git", "task-marker"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await waitForTimelineLayout(page);
    await page.getByTestId("turn-changes").last().getByRole("button", { name: "Review" }).click();
    await expect(page.locator('.diff-panel__file[data-file-path="feature.ts"]')).toBeVisible();
    await page.screenshot({ path: info.outputPath("same-file-review.png") });
  } finally {
    await app.close();
    await server.close();
  }
});

test("Request fix blocks bulk cleanup and still permits a focused edit", async () => {
  // The fixture has no such executable. Even a regression cannot launch a cleaner.
  const calls: ScriptedReply[] = [
    { tool: "write", args: { path: "report.txt", content: "draft" } },
    { text: "Draft created." },
    { tool: "bash", args: { command: "./absent-tools/cargo clean -p example && echo checked" } },
    {
      tool: "edit",
      args: { path: "report.txt", edits: [{ oldText: "draft", newText: "reviewed" }] },
    },
    { text: "Report updated." },
  ];
  const { server, launch, file } = await setup(() => calls.shift()!);
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Create task", exact: true }).click();
    await page.getByRole("textbox", { name: "Task", exact: true }).fill("Draft a report.");
    await page.getByRole("button", { name: "Start task" }).click();
    const changes = page.getByTestId("turn-changes").last();
    await expect(changes).toContainText("report.txt");
    await waitForTimelineLayout(page);
    await changes.getByRole("button", { name: "Request fix" }).click();
    const fix = page.getByRole("region", { name: "Request a fix" });
    await fix.getByRole("textbox", { name: "Task" }).fill("Update the report.");
    await fix.getByRole("button", { name: "Start task" }).click();
    await expect(page.getByText("Report updated.", { exact: true })).toBeVisible();
    expect(server.requests.at(-2)?.messages.at(-1)?.content).toContain("Bulk cleanup blocked");
    await waitForTimelineLayout(page);
    await page.getByRole("button", { name: /absent-tools\/cargo/ }).click();
    await expect(page.getByText(/Bulk cleanup blocked/).first()).toBeVisible();
    expect(await readFile(join(file, "..", "report.txt"), "utf8")).toBe("reviewed");
  } finally {
    await app.close();
    await server.close();
  }
});

test("approved task conforms written source files to project standards and supports mktemp", async () => {
  const calls: ScriptedReply[] = [
    { tool: "write", args: { path: "src/board.rs", content: "pub struct Board;" } },
  ];
  if (process.platform === "darwin") {
    calls.push(
      {
        tool: "bash",
        args: {
          command:
            'd=$(mktemp -d) && test -d "$d" && printf "%s" "$d" > mktemp-dir && printf "%s" "$PATH" > shell-path',
        },
      },
      {
        tool: "bash",
        args: { command: "(exit 101) | tail -5 && echo BAD > masked-failure.txt" },
      },
      {
        tool: "bash",
        args: { command: "yes | head -n 2 >/dev/null" },
      },
    );
  }
  calls.push({ text: "Conforming work complete." });
  const { server, launch, file } = await setup(() => calls.shift()!);
  const cwd = dirname(file);
  await writeFile(join(cwd, "Cargo.toml"), '[package]\nname = "demo"\n');
  const app = await launch(
    process.platform === "darwin"
      ? { PATH: "/usr/bin:/bin", PI_APP_TEST_LOAD_SHELL_ENV: "1" }
      : undefined,
  );
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Create task", exact: true }).click();
    await page.getByRole("textbox", { name: "Task", exact: true }).fill("Add a Board type.");
    await page.getByRole("button", { name: "Start task" }).click();
    await expect(page.getByText("Conforming work complete.", { exact: true })).toBeVisible({
      timeout: 15000,
    });
    expect(await readFile(join(cwd, "src", "board.rs"), "utf8")).toBe("pub struct Board;\n");
    if (process.platform === "darwin") {
      expect((await readFile(join(cwd, "mktemp-dir"), "utf8")).trim().length).toBeGreaterThan(0);
      const shellPath = await readFile(join(cwd, "shell-path"), "utf8");
      expect(shellPath).toContain("/opt/homebrew/bin");
      expect(shellPath.split(":").length).toBeGreaterThan(2);
      await expect(readFile(join(cwd, "masked-failure.txt"))).rejects.toMatchObject({
        code: "ENOENT",
      });
      const pipedFailureResult = server.requests.at(-2)?.messages.at(-1)?.content;
      expect(pipedFailureResult).toContain("Command exited with code 101");
      const sigpipeResult = server.requests.at(-1)?.messages.at(-1)?.content;
      expect(sigpipeResult).not.toContain("Command exited with code");
    }
  } finally {
    await app.close();
    await server.close();
  }
});

test("selected file access stays on the approved edit through Request fix and Retry", async () => {
  const grants: string[][] = [];
  let edit = 0;
  const { server, launch, file } = await setup((request) => {
    if (!requestText(request).includes("Approved task"))
      return { text: "Task: Change the feature." };
    grants.push([...request.toolNames].sort());
    if (request.messages.at(-1)?.role === "tool") return { text: "Edited " + edit };
    edit++;
    return {
      tool: "edit",
      args: {
        path: "feature.ts",
        edits: [{ oldText: edit === 1 ? "true" : String(edit - 1), newText: String(edit) }],
      },
    };
  });
  await writeFile(join(dirname(file), "unchanged.ts"), "// unrelated draft");
  const grant = "feature.ts\nunchanged.ts";
  let app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Maintain", exact: true }).click();
    await page
      .getByRole("region", { name: "Suggested task" })
      .getByRole("button", { name: "Edit", exact: true })
      .click();
    const task = page.getByRole("textbox", { name: "Task", exact: true });
    const start = page.locator(".task-draft").getByRole("button", { name: "Start task" });
    const files = page.getByRole("textbox", {
      name: "Files Pi may read and edit",
      exact: true,
    });
    await files.fill(grant);
    await start.click();
    await expect(page.getByText("Edited 1", { exact: true })).toBeVisible();
    await page
      .getByTestId("turn-changes")
      .last()
      .getByRole("button", { name: "Request fix" })
      .click();
    await expect(files).toHaveValue(grant);
    await task.fill("Make another edit.");
    await start.click();
    await expect(page.getByText("Edited 2", { exact: true })).toBeVisible();
    await page.getByTestId("retry-task").last().click();
    await expect(files).toHaveValue(grant);
    await start.click();
    await expect(page.getByText("Edited 3", { exact: true })).toBeVisible();
    await app.close();
    app = await launch();
    const reopened = await app.firstWindow();
    await reopened.getByTestId("retry-task").first().click();
    await expect(reopened.getByLabel("Files Pi may read and edit")).toHaveValue(grant);
    await reopened.getByRole("button", { name: "Cancel", exact: true }).click();
    await reopened
      .getByTestId("turn-changes")
      .first()
      .getByRole("button", { name: "Request fix" })
      .click();
    await expect(reopened.getByLabel("Files Pi may read and edit")).toHaveValue(grant);
    expect(grants).toEqual(Array.from({ length: 6 }, () => ["edit", "read"]));
    expect(await readFile(file, "utf8")).toBe("export const feature = 3;\n");
  } finally {
    await app.close();
    await server.close();
  }
});

test("refine, focus, reopen and switch objectives without losing other ideas", async ({}, info) => {
  const aim = "Make an editor for writers.";
  const first = "Save working drafts.";
  const second = "Add a quiet reading mode.";
  const revised = "Save working drafts offline.";
  const notes = "also i want to exprt pdfs";
  const { server, launch } = await setup((request) => {
    const text = requestText(request);
    if (!text.startsWith("<project_direction_draft>")) return { text: response };
    if (text.includes(notes)) return { text: "Export PDF files." };
    return {
      text: JSON.stringify({
        direction: aim,
        objectives: [{ text: first }, { text: second }],
      }),
    };
  });
  let app = await launch();
  try {
    let page = await app.firstWindow();
    await createNamedThread(page, "Writing");
    await page.getByRole("button", { name: "Set project direction" }).click();
    const dialog = () => page.getByRole("dialog", { name: "Project direction" });
    const refine = () => dialog().getByRole("button", { name: "Refine thoughts" }).click();
    await dialog()
      .getByLabel("Project direction", { exact: true })
      .fill("An editor for writers. Save drafts, and give me a quiet reading mode.");
    await dialog().getByRole("button", { name: "Refine direction" }).click();
    await dialog().getByLabel("Focus on objective 2").check();
    await dialog().getByLabel("New thoughts", { exact: true }).fill(notes);
    await refine();
    await expect(dialog().getByLabel("Objective 3", { exact: true })).toHaveValue(
      "Export PDF files.",
    );
    await expect(dialog().getByLabel("Focus on objective 2")).toBeChecked();
    await dialog().getByRole("button", { name: "Undo" }).click();
    await expect(dialog().getByLabel("New thoughts", { exact: true })).toHaveValue(notes);
    await expect(dialog().getByLabel("Objective 1", { exact: true })).toHaveValue(first);
    await refine();
    await expect(dialog().getByLabel("Objective 3", { exact: true })).toHaveValue(
      "Export PDF files.",
    );
    expect(requestText(server.requests.at(-1)!)).not.toContain(first);
    await dialog().getByLabel("Objective 1", { exact: true }).fill(revised);
    await dialog().getByLabel("Mark objective 3 complete").click();
    await page.screenshot({ path: info.outputPath("organized.png") });
    await dialog().getByRole("button", { name: "Save & Build" }).click();
    await expect
      .poll(() => requestText(server.requests.at(-1)!))
      .toBe(
        DEFAULT_SUGGESTION_PROMPTS["next-step"] +
          "\n\nProject direction: " +
          aim +
          "\n\nCurrent focus: " +
          second,
      );
    await expect(page.getByRole("button", { name: "Try this", exact: true })).toBeEnabled();
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    const picker = page.getByRole("combobox", { name: "Current focus" });
    await expect(picker).toHaveValue("1");
    await picker.selectOption({ label: revised });
    await expect(picker).toHaveValue("0");
    await page.getByRole("button", { name: "Maintain", exact: true }).click();
    await expect
      .poll(() => requestText(server.requests.at(-1)!))
      .toBe(
        DEFAULT_SUGGESTION_PROMPTS.maintain +
          "\n\nProject direction: " +
          aim +
          "\n\nCurrent focus: " +
          revised,
      );
    await expect(page.getByRole("button", { name: "Try this", exact: true })).toBeEnabled();
    await openNewThreadSurface(page);
    await expect(picker).toHaveValue("0");
    await expect(page.getByLabel("New thoughts", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Edit project direction" }).click();
    await expect(dialog().getByLabel("Focus on objective 1")).toBeChecked();
    await dialog().getByText("Completed (1)").click();
    await dialog().getByRole("button", { name: "Reopen" }).click();
    await expect(dialog().getByLabel("Objective 3", { exact: true })).toHaveValue(
      "Export PDF files.",
    );
    await dialog().getByRole("button", { name: "Cancel" }).click();
    await picker.selectOption({ label: "Let Pi choose" });
    await expect(picker).toHaveValue("");
    await page.screenshot({ path: info.outputPath("choice.png") });
    await page.getByRole("button", { name: "Build", exact: true }).click();
    await expect
      .poll(() => requestText(server.requests.at(-1)!))
      .toContain("Choose one objective:\n- " + revised + "\n- " + second);
    await expect(page.getByRole("combobox", { name: "Current focus" })).toHaveValue("");
  } finally {
    await app.close();
    await server.close();
  }
});

test("a new thread opens multiple ideas in a reversible editor and keeps the home compact", async ({}, info) => {
  const rough = "Make a writing app. Save locally and add dark mode.";
  const { server, launch } = await setup(() => ({
    text: JSON.stringify({
      direction: "Make a writing app.",
      objectives: [{ text: "Save locally" }, { text: "Dark mode" }],
    }),
  }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    const field = page.getByLabel("Project direction", { exact: true });
    await field.fill(rough);
    await page.getByRole("button", { name: "Refine direction" }).click();
    const modal = page.getByRole("dialog", { name: "Project direction" });
    await modal.getByLabel("Focus on objective 2").check();
    await modal.getByRole("button", { name: "Undo" }).click();
    await expect(modal.getByRole("textbox", { name: "Project direction" })).toHaveValue(rough);
    await modal.getByRole("button", { name: "Cancel" }).click();
    await expect(field).toHaveValue(rough);
    await page.getByRole("button", { name: "Refine direction" }).click();
    await modal.getByLabel("Focus on objective 2").check();
    await modal.getByLabel("Remove objective 1").click();
    await expect(modal.getByLabel("Focus on objective 1")).toBeChecked();
    await modal.getByRole("button", { name: "Undo" }).click();
    await modal.getByRole("button", { name: "Save direction" }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByText("Current focus", { exact: true })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Current focus" })).toHaveValue("1");
    await expect(page.getByRole("textbox")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save direction" })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("home.png"), scale: "css" });
    expect(server.requests).toHaveLength(2);
  } finally {
    await app.close();
    await server.close();
  }
});

test("a long direction keeps the current focus and new thoughts in reach on reopen", async () => {
  const { server, launch } = await setup(() => ({
    text: JSON.stringify({
      direction: "Improve the journal.",
      objectives: [
        "Search by date",
        "Recover drafts",
        "Export to Markdown",
        "Add a reading mode",
        "Fix sync",
        "Show tags",
        "Remember the last entry",
      ].map((text) => ({ text })),
    }),
  }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await app.electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].setSize(900, 620),
    );
    await page.getByLabel("Project direction", { exact: true }).fill("A bunch of journal ideas");
    await page.getByRole("button", { name: "Refine direction" }).click();
    const modal = page.getByRole("dialog", { name: "Project direction" });
    const selected = modal.getByLabel("Focus on objective 7");
    await selected.check();
    await modal.getByRole("button", { name: "Save direction" }).click();
    await page.getByRole("button", { name: "Edit project direction" }).click();
    await expect(selected).toBeChecked();
    await expect(selected).toBeInViewport({ ratio: 1 });
    await expect(modal.getByLabel("New thoughts", { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(modal.getByRole("button", { name: "Refine thoughts" })).toBeInViewport({
      ratio: 1,
    });
  } finally {
    await app.close();
    await server.close();
  }
});

test("Add objective lets the first thought be refined or kept as written", async ({}, info) => {
  const aim = "Prepare the game for a full release.";
  const note = "rendering pipelines are bloated and dont work together";
  const refined = "Simplify and align the rendering pipelines.";
  const { server, launch } = await setup(() => ({ text: refined }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByLabel("Project direction", { exact: true }).fill(aim);
    await page.getByRole("button", { name: "Expand project direction" }).click();
    const modal = page.getByRole("dialog", { name: "Project direction" });
    const button = (name: string) => modal.getByRole("button", { name, exact: true });
    const thoughts = modal.getByLabel("New thoughts", { exact: true });
    const first = modal.getByLabel("Objective 1", { exact: true });
    await button("Add objective").click();
    await expect(thoughts).toBeFocused();
    await thoughts.fill(note);
    await expect(modal.getByRole("button", { name: /^Refine/ })).toBeEnabled();
    await expect(first).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("first-thought.png"), scale: "css" });
    await button("Refine thoughts").click();
    await expect(first).toHaveValue(refined);
    expect(requestText(server.requests[0]!)).toContain(note);
    expect(requestText(server.requests[0]!)).not.toContain(aim);
    await expect(modal.getByLabel("Project direction", { exact: true })).toHaveValue(aim);
    await button("Undo").click();
    await expect(thoughts).toHaveValue(note);
    await expect(thoughts).toBeFocused();
    await button("Add as written").click();
    await page.keyboard.type("another note");
    await expect(thoughts).toHaveValue("another note");
    await thoughts.fill("");
    await expect(first).toHaveValue(note);
    await button("Save direction").click();
    await page.getByRole("button", { name: "Edit project direction" }).click();
    await expect(first).toHaveValue(note);
    await expect(modal.getByLabel("Objective 2", { exact: true })).toHaveCount(0);
    expect(server.requests).toHaveLength(1);
  } finally {
    await app.close();
    await server.close();
  }
});

test("failed and duplicate refinements leave the written note and the chosen focus intact", async () => {
  const { server, launch } = await setup((request) => ({
    text: requestText(request).includes("fix seams")
      ? '{"direction":"New","objectives":['
      : "Measure GPU usage.",
  }));
  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Expand project direction" }).click();
    const modal = page.getByRole("dialog", { name: "Project direction" });
    const button = (name: string) => modal.getByRole("button", { name, exact: true });
    const note = modal.getByLabel("New thoughts", { exact: true });
    await button("Add objective").click();
    await note.fill("Measure GPU usage.");
    await button("Add as written").click();
    const focus = modal.getByLabel("Focus on objective 1");
    await focus.check();
    for (const text of ["check performance", "fix seams"]) {
      await note.fill(text);
      await button("Refine thoughts").click();
      await expect(modal.getByRole("alert")).toBeVisible();
      await expect(note).toHaveValue(text);
      await expect(focus).toBeChecked();
      await expect(modal.getByLabel("Objective 2", { exact: true })).toHaveCount(0);
    }
    await button("Add as written").click();
    await expect(modal.getByRole("alert")).toHaveCount(0);
    await expect(modal.getByLabel("Objective 2", { exact: true })).toHaveValue("fix seams");
    await expect(focus).toBeChecked();
    // Dropping the Undo action on the first keystroke must not steal the remaining text.
    await note.fill("An unrelated note");
    await button("Remove objective 2").click();
    const first = modal.getByLabel("Objective 1", { exact: true });
    await first.press("End");
    await page.keyboard.type(" Compare scenes.");
    await expect(first).toHaveValue("Measure GPU usage. Compare scenes.");
    await expect(note).toHaveValue("An unrelated note");
    expect(server.requests).toHaveLength(2);
  } finally {
    await app.close();
    await server.close();
  }
});

test("Decision Card resolves Build forks across restart, updates direction, and feeds approved tasks", async ({}, info) => {
  const chessDirection = "Build a chess engine in Rust.";
  const decisionReply = [
    "Checked the empty checkout against the chess engine direction.",
    "",
    "Decision: How should the engine be used first?",
    "Evidence: The project has no CLI, library API, or UCI entrypoint yet.",
    "- UCI protocol over stdin/stdout (Recommended) — Plugs into chess GUIs and automated matches.",
    "- Interactive terminal CLI — Play right in the terminal.",
    "",
    "Decision: Which board representation should we commit to?",
    "Evidence: Changing board layout later rewrites every move generator.",
    "- Bitboards (u64) (Recommended) — Best performance ceiling in Rust.",
    "- 8x8 mailbox array — Simpler initial code, slower search later.",
  ].join("\n");
  const tailoredTask =
    "Create src/bitboard.rs with Bitboard(u64) and UCI scaffolding, then verify with cargo test.";
  const executionReply = "Created src/bitboard.rs and verified with cargo test.";
  const expectedDecisionPrompt = decisionReplyMessage([
    {
      question: "How should the engine be used first?",
      choice: "UCI protocol over stdin/stdout",
    },
    {
      question: "Which board representation should we commit to?",
      choice: "Bitboards with perft verification",
    },
  ]);

  const { server, launch } = await setup((request) => {
    const input = requestText(request);
    if (input === expectedDecisionPrompt) {
      return {
        text: `Using UCI + bitboards with perft verification.\n\nTask: ${tailoredTask}`,
      };
    }
    if (input.startsWith(DEFAULT_SUGGESTION_PROMPTS.start)) {
      return { text: executionReply };
    }
    return { text: decisionReply };
  });

  let app = await launch();
  try {
    let page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByLabel("Project direction", { exact: true }).fill(chessDirection);
    await page.getByRole("button", { name: "Build", exact: true }).click();

    const card = () => page.getByRole("form", { name: "Decisions needed" });
    await expect(card()).toBeVisible();
    await expect(page.locator(".timeline-item--assistant")).toContainText(
      "Checked the empty checkout against the chess engine direction.",
    );
    // Step 1 of 2 is focused; Evidence is collapsed behind "Why this came up" until opened.
    await expect(card().locator(".decision-card__step-count")).toHaveText("1 of 2");
    await expect(card().getByText("Recommended")).toHaveCount(1);
    await expect(card().getByRole("button", { name: "Next" })).toBeDisabled();
    await expect(card().locator(".decision-card__evidence")).not.toBeVisible();
    await card().getByText("Why this came up").click();
    await expect(card().locator(".decision-card__evidence")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try this" })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("decision-card.png"), scale: "css" });

    // Unanswered Decision Cards persist across restart directly from the JSONL session file.
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await expect(card()).toBeVisible();
    await expect(card().getByRole("button", { name: "Next" })).toBeDisabled();

    // Answer step 1 and advance to step 2.
    await card()
      .getByRole("radio", { name: /UCI protocol over stdin\/stdout/ })
      .check();
    await expect(card().getByRole("button", { name: "Next" })).toBeEnabled();
    await card().getByRole("button", { name: "Next" }).click();
    await expect(card().locator(".decision-card__step-count")).toHaveText("2 of 2");
    await expect(card().getByRole("button", { name: "Continue" })).toBeDisabled();

    // Quiet "+ Custom answer" unlocks Continue and can optionally save choices to direction.
    await card().getByRole("button", { name: "+ Custom answer" }).click();
    const customInput = card().getByRole("textbox", {
      name: "Custom answer for Which board representation should we commit to?",
    });
    await expect(customInput).toBeFocused();
    await expect(card().getByRole("button", { name: "Continue" })).toBeDisabled();
    await customInput.fill("Bitboards with perft verification");
    await expect(card().getByRole("button", { name: "Continue" })).toBeEnabled();
    await card().getByRole("checkbox", { name: "Add choices to Project Direction" }).check();
    await card().getByRole("button", { name: "Continue" }).click();

    const proposal = page.getByRole("region", { name: "Suggested task" });
    await expect(proposal).toBeVisible();
    await expect(proposal.locator(".task-proposal__text")).toHaveText(tailoredTask);
    await expect(card()).toHaveCount(0);

    // Direction header reflects the saved decisions for future fresh-context cycles.
    await expect(page.getByRole("button", { name: "Edit project direction" })).toContainText(
      "UCI protocol over stdin/stdout",
    );

    // Decision continuation stays in the same discovery context (no fresh-context reset).
    expect(server.requests).toHaveLength(2);
    const decideRequest = server.requests[1]!;
    expect(requestText(decideRequest)).toBe(expectedDecisionPrompt);
    expect(decideRequest.messages.some(({ content }) => content.includes(decisionReply))).toBe(
      true,
    );

    // Starting the resulting task passes original discovery + director decisions into fresh execution.
    await proposal.getByRole("button", { name: "Start task" }).click();
    await expect(page.locator(".timeline-item--assistant").last()).toContainText(executionReply);
    expect(server.requests).toHaveLength(3);
    const executionRequest = server.requests[2]!;
    const executionMessages = executionRequest.messages
      .filter(({ role }) => role === "user")
      .map(({ content }) => content)
      .join("\n\n");
    expect(executionMessages).toContain("Director decisions:");
    expect(executionMessages).toContain(
      "- How should the engine be used first: UCI protocol over stdin/stdout",
    );
    expect(executionMessages).toContain(
      "- Which board representation should we commit to: Bitboards with perft verification",
    );
  } finally {
    await app.close();
    await server.close();
  }
});

test("Maintain Decision Card supports Let Pi decide in the same discovery context", async () => {
  const maintainFork = [
    "Found chunk re-baking stalls during sun-angle updates in src/gfx/renderer.rs.",
    "",
    "Decision: How should we handle runtime shadow updates?",
    "Evidence: Re-baking all chunks across 64 sun buckets causes frame spikes.",
    "- Static baked sun angle (Recommended) — Eliminates frame spikes immediately.",
    "- Amortized 1-chunk-per-frame rebake — Keeps moving shadows with added complexity.",
  ].join("\n");
  const delegatedTask = "Switch update_chunks to static baked shadows and add a regression test.";

  const { server, launch } = await setup((request) => {
    const input = requestText(request);
    if (input === DELEGATE_DECISION_INSTRUCTION) {
      return {
        text: `Choosing static baked shadows for frame stability.\n\nTask: ${delegatedTask}`,
      };
    }
    return { text: maintainFork };
  });

  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByRole("button", { name: "Maintain", exact: true }).click();

    const card = page.getByRole("form", { name: "Decision needed" });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Let Pi decide" }).click();

    const proposal = page.getByRole("region", { name: "Suggested task" });
    await expect(proposal).toBeVisible();
    await expect(proposal.locator(".task-proposal__text")).toHaveText(delegatedTask);
    expect(server.requests).toHaveLength(2);
    expect(requestText(server.requests[1]!)).toBe(DELEGATE_DECISION_INSTRUCTION);
    expect(server.requests[1]!.messages.some(({ content }) => content.includes(maintainFork))).toBe(
      true,
    );
  } finally {
    await app.close();
    await server.close();
  }
});

test("Decision Card handles Stop + Retry, Direction editor persistence, and Edit on resolved task", async () => {
  const direction = "Build a fast local search tool.";
  const forkReply = [
    "No indexing implementation exists yet.",
    "",
    "Decision: Which index storage should we use?",
    "Evidence: feature.ts has no persistence layer yet.",
    "- In-memory trigram index (Recommended) — Fastest for <100k files, rebuilt on launch.",
    "- SQLite FTS5 — Persists across restarts, adds native dependency.",
  ].join("\n");
  const tailoredTask = "Add an in-memory trigram index in feature.ts and verify with unit tests.";
  const holdFirstDecide = deferred();
  let decideAttempts = 0;

  const { server, launch } = await setup((request) => {
    const input = requestText(request);
    if (input.includes("Which index storage should we use")) {
      decideAttempts += 1;
      if (decideAttempts === 1) {
        return {
          text: "Thinking about index design...",
          finishAfter: holdFirstDecide.promise,
        };
      }
      return {
        text: `Using in-memory trigram index.\n\nTask: ${tailoredTask}`,
      };
    }
    return { text: forkReply };
  });

  let app = await launch();
  try {
    let page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByLabel("Project direction", { exact: true }).fill(direction);
    await page.getByRole("button", { name: "Build", exact: true }).click();

    const card = page.getByRole("form", { name: "Decision needed" });
    await expect(card).toBeVisible();
    await card.getByRole("radio", { name: /In-memory trigram index/ }).check();
    await card.getByRole("checkbox", { name: "Add choices to Project Direction" }).check();
    await card.getByRole("button", { name: "Continue" }).click();

    // Stop mid-continuation and confirm Retry recovers in the same discovery context.
    await expect(page.locator(".timeline-item--assistant").last()).toContainText(
      "Thinking about index design...",
    );
    await expect(page.getByRole("button", { name: "Stop run" })).toBeVisible();
    await page.getByRole("button", { name: "Stop run" }).click();
    holdFirstDecide.open();

    const retry = page.getByRole("button", { name: "Retry", exact: true });
    await expect(retry).toBeVisible();
    await retry.click();

    const proposal = page.getByRole("region", { name: "Suggested task" });
    await expect(proposal).toBeVisible();
    await expect(proposal.locator(".task-proposal__text")).toHaveText(tailoredTask);
    expect(decideAttempts).toBe(2);
    expect(
      server.requests.at(-1)!.messages.some(({ content }) => content.includes(forkReply)),
    ).toBe(true);

    // Edit opens the Task Draft editor with the resolved task wording intact.
    await proposal.getByRole("button", { name: "Edit", exact: true }).click();
    const dialog = page.getByRole("region", { name: "Review task" });
    await expect(dialog.getByRole("textbox", { name: "Task" })).toHaveValue(tailoredTask);
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // Direction editor shows the appended decision cleanly and persists across restart.
    await app.close();
    app = await launch();
    page = await app.firstWindow();
    await page.getByRole("button", { name: "Edit project direction" }).click();
    const goalDialog = page.getByRole("dialog", { name: "Project direction" });
    await expect(goalDialog.getByRole("textbox", { name: "Project direction" })).toHaveValue(
      `${direction}\n- Which index storage should we use: In-memory trigram index`,
    );
  } finally {
    holdFirstDecide.open();
    await app.close();
    await server.close();
  }
});

test("Decision Card re-renders after brainstorming in normal chat and resolves into a task", async () => {
  const forkReply = [
    "Found pure-bitboard Board in src/bitboard.rs.",
    "",
    "Decision: How should game state be represented?",
    "Evidence: Board currently holds only piece placement.",
    "- Separate GameState wrapper (Recommended) — Clean separation and fast Copy for search.",
    "- Extend Board directly — Fewer types, tighter coupling between placement and rules.",
  ].join("\n");
  const tailoredTask = "Add GameState in src/state.rs wrapping Board and verify with cargo test.";

  const { server, launch } = await setup((request) => {
    const input = requestText(request);
    if (input.includes("biased on the design notes")) {
      return {
        text: "On long-term merit, keeping Board as placement and wrapping state in a Copy GameState scales cleanly into alpha-beta search.",
      };
    }
    if (input.includes("ask me the questions again")) {
      return { text: forkReply };
    }
    if (input.includes("Separate GameState wrapper")) {
      return { text: `Building GameState wrapper.\n\nTask: ${tailoredTask}` };
    }
    return { text: forkReply };
  });

  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page
      .getByLabel("Project direction", { exact: true })
      .fill("Build a chess engine in Rust.");
    await page.getByRole("button", { name: "Build", exact: true }).click();

    const card = () => page.getByRole("form", { name: "Decision needed" });
    await expect(card()).toBeVisible();

    // Brainstorm freely in the normal composer; the old card steps aside during chat.
    const composer = page.getByTestId("composer");
    await composer.fill("Are you biased on the design notes or is GameState better long-term?");
    await composer.press("Enter");
    await expect(page.locator(".timeline-item--assistant").last()).toContainText(
      "On long-term merit",
    );
    await expect(card()).toHaveCount(0);

    // Asking the agent to re-present the decisions brings the live Decision Card right back.
    await composer.fill("Can you ask me the questions again so I can answer now?");
    await composer.press("Enter");
    await expect(card()).toBeVisible();

    await card()
      .getByRole("radio", { name: /Separate GameState wrapper/ })
      .check();
    await card().getByRole("button", { name: "Continue" }).click();

    const proposal = page.getByRole("region", { name: "Suggested task" });
    await expect(proposal).toBeVisible();
    await expect(proposal.locator(".task-proposal__text")).toHaveText(tailoredTask);
  } finally {
    await app.close();
    await server.close();
  }
});

test("Auto runs fast-track build cycles and self-disarms on a Decision Card", async () => {
  let discoveryCount = 0;
  let taskCount = 0;
  const forkReply = [
    "Observed: two core modules are built, and the public interface is now unset.",
    "",
    "Decision: Which interface should the engine expose?",
    "Evidence: src/ only contains internal modules with no CLI or server entry point.",
    "- UCI protocol binary (Recommended) — Standard chess engine interface.",
    "- Library crate only — Keeps scope internal.",
  ].join("\n");
  const tailoredTask = "Add a UCI protocol loop in src/main.rs and verify with cargo test.";

  const { server, launch } = await setup((request) => {
    const input = requestText(request);
    if (input.includes("Approved task")) {
      taskCount += 1;
      return { text: `Completed task ${taskCount}.` };
    }
    if (input.includes("UCI protocol binary")) {
      return { text: `Building UCI.\n\nTask: ${tailoredTask}` };
    }
    discoveryCount += 1;
    if (discoveryCount === 1) {
      return { text: "Board module is missing.\n\nTask: Add src/board.rs and verify." };
    }
    if (discoveryCount === 2) {
      return { text: "Move generation is missing.\n\nTask: Add src/moves.rs and verify." };
    }
    return { text: forkReply };
  });

  const app = await launch();
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "Auto Decision Fork");
    const actions = page.getByRole("group", { name: "Suggestion actions" });
    await actions.getByRole("button", { name: "Auto", exact: true }).click();

    // Auto executes 2 fast-track tasks, then pauses on the 3rd discovery's Decision Card.
    const card = page.getByRole("form", { name: "Decision needed" });
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".composer__auto-status")).toContainText(
      "Auto paused for your decision.",
    );
    expect(taskCount).toBe(2);
    expect(discoveryCount).toBe(3);

    // Dismissing the status notice and answering the Decision Card works normally afterward.
    await page.getByRole("button", { name: "Dismiss Auto status" }).click();
    await card.getByRole("radio", { name: /UCI protocol binary/ }).check();
    await card.getByRole("button", { name: "Continue" }).click();

    const proposal = page.getByRole("region", { name: "Suggested task" });
    await expect(proposal).toBeVisible();
    await expect(proposal.locator(".task-proposal__text")).toHaveText(tailoredTask);
  } finally {
    await app.close();
    await server.close();
  }
});

test("Auto pauses immediately when a task fails its final bash verification check", async () => {
  let discoveryCount = 0;
  let taskTurnStep = 0;

  const { server, launch } = await setup((request) => {
    const input = requestText(request);
    if (request.messages.some((m) => m.role === "tool")) {
      return { text: "Tried running tests but the check failed." };
    }
    if (input.includes("Approved task")) {
      taskTurnStep += 1;
      return { tool: "bash", args: { command: "exit 1" } };
    }
    discoveryCount += 1;
    return {
      text: `Step ${discoveryCount} is ready.\n\nTask: Run the verification check for step ${discoveryCount}.`,
    };
  });

  const app = await launch();
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "Auto Verification Failure");
    const actions = page.getByRole("group", { name: "Suggestion actions" });
    await actions.getByRole("button", { name: "Auto", exact: true }).click();

    const alert = page.locator(".composer__auto-status--error");
    await expect(alert).toBeVisible({ timeout: 20_000 });
    await expect(alert).toContainText("final verification command failed");
    // Must not proceed to a second discovery cycle after failing verification.
    expect(discoveryCount).toBe(1);
    expect(taskTurnStep).toBe(1);
    await expect(actions.getByRole("button", { name: "Auto", exact: true })).toBeEnabled();
  } finally {
    await app.close();
    await server.close();
  }
});

test("Auto runs a periodic Maintain pass after 3 builds and stops at the 5-step budget", async () => {
  const intents: string[] = [];
  let taskCount = 0;

  const { server, launch } = await setup((request) => {
    const input = requestText(request);
    if (input.includes("Approved task")) {
      taskCount += 1;
      return { text: `Completed step ${taskCount}.` };
    }
    if (input.includes(DEFAULT_SUGGESTION_PROMPTS.maintain)) {
      intents.push("maintain");
      return {
        text: "Everything looks clean and well-tested; nothing needs maintenance right now.",
      };
    }
    intents.push("build");
    return {
      text: `Next capability ${intents.length}.\n\nTask: Implement capability ${intents.length}.`,
    };
  });

  const app = await launch();
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "Auto Periodic Maintain");
    const actions = page.getByRole("group", { name: "Suggestion actions" });
    await actions.getByRole("button", { name: "Auto", exact: true }).click();

    await expect(page.locator(".composer__auto-status")).toContainText(
      "Auto completed 5 of 5 steps.",
      {
        timeout: 30_000,
      },
    );
    expect(taskCount).toBe(5);
    expect(intents).toEqual(["build", "build", "build", "maintain", "build", "build"]);
    await expect(actions.getByRole("button", { name: "Auto", exact: true })).toBeEnabled();
  } finally {
    await app.close();
    await server.close();
  }
});

test("Pause Auto disarms cleanly mid-run", async () => {
  let taskCount = 0;
  let releaseSecondTask: (() => void) | undefined;
  const secondTaskBlocked = new Promise<void>((resolve) => {
    releaseSecondTask = resolve;
  });

  const { server, launch } = await setup(async (request) => {
    const input = requestText(request);
    if (input.includes("Approved task")) {
      taskCount += 1;
      if (taskCount === 2) {
        await secondTaskBlocked;
      }
      return { text: `Completed task ${taskCount}.` };
    }
    return { text: `Step ${taskCount + 1} ready.\n\nTask: Do step ${taskCount + 1}.` };
  });

  const app = await launch();
  try {
    const page = await app.firstWindow();
    await createNamedThread(page, "Auto Pause Mid-Run");
    const actions = page.getByRole("group", { name: "Suggestion actions" });
    await actions.getByRole("button", { name: "Auto", exact: true }).click();

    const pause = page.getByRole("button", { name: "Pause Auto" });
    await expect(pause).toBeVisible();
    await expect(page.locator(".composer__auto-status")).toContainText("Step 2/5 · Running task…", {
      timeout: 15_000,
    });

    await pause.click();
    releaseSecondTask?.();

    await expect(page.locator(".composer__auto-status")).toContainText("Auto paused.", {
      timeout: 15_000,
    });
    await expect(actions.getByRole("button", { name: "Auto", exact: true })).toBeEnabled();
    expect(taskCount).toBe(2);
  } finally {
    releaseSecondTask?.();
    await app.close();
    await server.close();
  }
});

test("Decision Card Dig deeper compares long-term trade-offs and re-presents the card", async () => {
  const initialFork = [
    "Decision: Which UI rendering family does the windowed crate use?",
    "Evidence: The workspace has no UI crate yet.",
    "- Immediate-mode rendering (Recommended) — Fast day-1 prototype; fights long transcripts later.",
    "- Retained scene graph — Scales to Zed-grade IDE text/layout; more upfront architecture.",
  ].join("\n");
  const deepFork = [
    "In 6–12 months, pure immediate-mode (egui-style) struggles with 10k-line virtualized transcripts and native text selection, while a retained scene graph (GPUI/Iced-style) holds up for a full coding IDE.",
    "",
    "Decision: Which UI rendering family does the windowed crate use?",
    "Evidence: The workspace has no UI crate yet.",
    "- Retained scene graph (Recommended) — Holds up for long transcripts and IDE polish; more upfront architecture.",
    "- Immediate-mode rendering — Fastest prototype; hits text-selection and scroll limits at scale.",
    "Rule: daily-driver IDE → Retained scene graph; quick throwaway prototype → Immediate-mode.",
  ].join("\n");
  const resolvedTask =
    "Create crates/gui with a retained scene graph shell and verify with cargo test.";

  const { server, launch } = await setup((request) => {
    const input = requestText(request);
    if (input.includes("Dig deeper into this decision")) {
      return { text: deepFork };
    }
    if (input.includes("Retained scene graph")) {
      return { text: `Building retained GUI.\n\nTask: ${resolvedTask}` };
    }
    return { text: initialFork };
  });

  const app = await launch();
  try {
    const page = await app.firstWindow();
    await openNewThreadSurface(page);
    await page.getByLabel("Project direction", { exact: true }).fill("Rewrite Pi-Max in Rust.");
    await page.getByRole("button", { name: "Build", exact: true }).click();

    const card = () => page.getByRole("form", { name: "Decision needed" });
    await expect(card()).toBeVisible();
    await card().getByRole("button", { name: "Dig deeper" }).click();

    await expect(page.locator(".timeline-item--assistant").last()).toContainText(
      "In 6–12 months, pure immediate-mode",
    );
    await expect(card()).toBeVisible();
    // Updated recommendation appears on the re-presented card; stays in same discovery context.
    await expect(
      card().locator(".decision-card__option").filter({ hasText: "Retained scene graph" }),
    ).toContainText("Recommended");
    await expect(card().locator(".decision-card__rule")).toContainText(
      "daily-driver IDE → Retained scene graph",
    );
    expect(server.requests).toHaveLength(2);
    expect(server.requests[1]!.messages.length).toBeGreaterThan(2);

    await card()
      .getByRole("radio", { name: /Retained scene graph/ })
      .check();
    await card().getByRole("button", { name: "Continue" }).click();

    const proposal = page.getByRole("region", { name: "Suggested task" });
    await expect(proposal).toBeVisible();
    await expect(proposal.locator(".task-proposal__text")).toHaveText(resolvedTask);
  } finally {
    await app.close();
    await server.close();
  }
});
