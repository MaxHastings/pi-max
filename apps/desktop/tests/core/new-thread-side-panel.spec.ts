import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  getDesktopState,
  launchDesktop,
  makeUserDataDir,
  makeWorkspace,
  openNewThreadSurface,
  selectSidePanel,
} from "../helpers/electron-app";
import { seedScriptedProvider, startScriptedOpenAiServer } from "../helpers/scripted-openai-server";

test("New thread keeps file actions tied to the chosen file and project direction", async () => {
  const userDataDir = await makeUserDataDir();
  const agentDir = join(userDataDir, "agent");
  const workspacePath = await makeWorkspace("new-thread-side-panel-workspace");
  const server = await startScriptedOpenAiServer(() => ({
    text: "Check the introduction.\n\nTask: Clarify the first paragraph.",
  }));
  await seedScriptedProvider(agentDir, server.baseUrl);
  const harness = await launchDesktop(userDataDir, {
    agentDir,
    scrubProviderEnv: true,
    initialWorkspaces: [workspacePath],
    testMode: "background",
  });

  try {
    const window = await harness.firstWindow();
    await openNewThreadSurface(window);

    const direction = window.getByLabel("Project direction", { exact: true });
    await direction.fill("Make setup faster.");
    await window.getByRole("button", { name: "Ask Pi a question" }).click();
    const question = window.getByTestId("new-thread-composer");
    await question.fill("How do I install this?");
    // The side panel toggle is available before a thread exists.
    const toggle = window.getByTestId("toggle-side-panel");
    await expect(toggle).toBeEnabled();
    await selectSidePanel(window, "Files");

    await expect(window.getByTestId("workbench-add-tab")).toHaveCount(0);
    const explorer = window.getByTestId("file-explorer");
    await expect(explorer).toBeVisible({ timeout: 15_000 });
    const row = window.locator('.file-workbench__tree-row--file[data-file-path="README.md"]');
    await expect(row).toBeVisible({ timeout: 15_000 });

    // Right-clicking a file opens the workflow menu without starting a thread.
    await row.click({ button: "right" });
    const menu = window.locator(".workflow-action-menu");
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("button", { name: "Build", exact: true })).toBeVisible();
    await expect(menu.getByRole("button", { name: "Maintain", exact: true })).toBeVisible();
    await expect(menu.getByRole("button", { name: "Create task", exact: true })).toBeVisible();

    // Still on the New thread surface with no sessions created.
    await expect(
      window.getByRole("heading", { name: /What direction do you want to take/ }),
    ).toBeVisible();
    const state = await getDesktopState(window);
    expect(state.activeView).toBe("new-thread");
    expect(state.workspaces).toHaveLength(1);
    expect(state.workspaces[0].sessions).toHaveLength(0);

    // Create task opens the workspace task draft in the canvas, still no thread.
    await menu.getByRole("button", { name: "Create task", exact: true }).click();
    const taskDraft = window.getByRole("region", { name: "Create task" });
    await expect(taskDraft).toBeVisible({ timeout: 15_000 });
    await expect(taskDraft.locator("pre")).toHaveText("File: README.md");
    await taskDraft.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(taskDraft).toHaveCount(0);
    await expect(
      window.getByRole("heading", { name: /What direction do you want to take/ }),
    ).toBeVisible();

    const afterDraft = await getDesktopState(window);
    expect(afterDraft.activeView).toBe("new-thread");
    expect(afterDraft.workspaces[0].sessions).toHaveLength(0);
    expect(server.requests).toHaveLength(0);
    await direction.fill("Make setup work offline.");
    await row.click({ button: "right" });
    await menu.getByRole("button", { name: "Maintain", exact: true }).click();
    await expect
      .poll(() => server.requests[0]?.messages.at(-1)?.content)
      .toContain("Focus on this file: README.md");
    expect(server.requests[0]?.messages.at(-1)?.content).toContain(
      "Project direction: Make setup work offline.",
    );
    await openNewThreadSurface(window);
    await expect(direction).toHaveValue("Make setup work offline.");
    if (!(await question.isVisible()))
      await window.getByRole("button", { name: "Ask Pi a question" }).click();
    await expect(question).toHaveValue("How do I install this?");
    await direction.fill("Draft for later.");
    await question.press("Enter");
    await expect
      .poll(() =>
        server.requests.some((req) => req.messages.at(-1)?.content === "How do I install this?"),
      )
      .toBe(true);
    await openNewThreadSurface(window);
    await expect(direction).toHaveValue("Draft for later.");
    await selectSidePanel(window, "Files");
    await row.click({ button: "right" });
    await menu.getByRole("button", { name: "Create task", exact: true }).click();
    await expect(taskDraft.locator("pre")).toHaveText("File: README.md");
    await taskDraft.getByRole("textbox", { name: "Task" }).fill("Document offline setup.");
    await taskDraft.getByRole("button", { name: "Start task" }).click();
    await expect
      .poll(
        () =>
          server.requests
            .find((req) => req.messages.at(-1)?.content.includes("Document offline setup."))
            ?.messages.at(-2)?.content,
      )
      .toContain("<reference>\nFile: README.md\n</reference>");
  } finally {
    await harness.close();
    await server.close();
  }
});
