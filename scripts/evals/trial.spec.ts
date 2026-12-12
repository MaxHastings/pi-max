import { expect, test } from "@playwright/test";
import { spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  existsSync,
  realpathSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, isAbsolute } from "node:path";
import {
  desktopShortcut,
  launchDesktop,
  openNewThreadSurface,
  initGitRepo,
  commitAllInGitRepo,
} from "../../apps/desktop/tests/helpers/electron-app";
import {
  approvedTask,
  DEFAULT_SUGGESTION_PROMPTS,
} from "../../apps/desktop/contracts/suggestion-prompts";
import { runWorkflow } from "./workflow";
import { readingList, sustainedList } from "./reading-list.mjs";
import { tasks } from "./tasks.mjs";
import { score, measure } from "./score.mjs";

const {
  PI_APP_REAL_AUTH_SOURCE_DIR: source,
  PI_GUI_MODEL: model,
  PI_GUI_PROVIDER: provider,
  EVAL_DIR: out,
} = process.env;
if (
  process.env.PI_APP_REAL_AUTH !== "1" ||
  !source ||
  !isAbsolute(source) ||
  !model ||
  !provider ||
  !out
)
  throw Error("Use pnpm eval:run with explicit live provider settings");
const config = JSON.parse(readFileSync(join(out, "config.json"), "utf8"));
const budget = config.seconds * 1000;
const selected: string[] = config.tasks;
const thinking: string = config.thinking;
function prepareAgent(profile: string) {
  const dir = join(profile, "agent");
  mkdirSync(dir, { mode: 0o700 });
  const save = (file: string, value: unknown) =>
    writeFileSync(join(dir, file), JSON.stringify(value), { mode: 0o600 });
  const read = (file: string) => JSON.parse(readFileSync(join(source!, file), "utf8"));
  const auth = read("auth.json")[provider!];
  save("auth.json", auth ? { [provider!]: auth } : {});
  if (existsSync(join(source!, "models.json"))) {
    const custom = read("models.json").providers?.[provider!];
    if (custom) save("models.json", { providers: { [provider!]: custom } });
  }
  save("settings.json", {
    defaultProvider: provider,
    defaultModel: model,
    enabledModels: [provider + "/" + model],
    defaultThinkingLevel: thinking,
  });
  return dir;
}

async function stock(cwd: string, agent: string, prompt: string) {
  const child = spawn(
    process.execPath,
    [
      resolve("node_modules/@earendil-works/pi-coding-agent/dist/cli.js"),
      "--offline",
      "--approve",
      "--provider",
      provider!,
      "--model",
      model!,
      "--thinking",
      thinking,
      "-p",
      "--",
      prompt,
    ],
    {
      cwd,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, PI_CODING_AGENT_DIR: agent },
      stdio: "ignore",
      detached: process.platform !== "win32",
    },
  );
  return new Promise<string>((done, fail) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (process.platform === "win32") child.kill();
      else if (child.pid && child.exitCode === null) process.kill(-child.pid, "SIGKILL");
    }, budget);
    child.once("error", (err) => {
      clearTimeout(timer);
      fail(err);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      done(timedOut ? "timeout" : code === 0 ? "finished" : "error");
    });
  });
}

async function desktop(
  cwd: string,
  agent: string,
  profile: string,
  prompt: string,
  dir: string,
  candidate?: string,
) {
  const launch = () =>
    launchDesktop(profile, {
      agentDir: agent,
      initialWorkspaces: [cwd],
      scrubProviderEnv: true,
      envOverrides: { PI_APP_TEST_MODE: undefined },
    });
  let app = await launch();
  async function ready(file: string) {
    await app.focusWindow();
    const page = await app.firstWindow();
    const doctor = await app.electronApp.evaluate(({ app, BrowserWindow }) => ({
      pid: process.pid,
      path: app.getAppPath(),
      profile: app.getPath("userData"),
      focused: BrowserWindow.getAllWindows()[0]?.isFocused(),
      visible: BrowserWindow.getAllWindows()[0]?.isVisible(),
      test: process.env.PI_APP_TEST_MODE ?? null,
      hooks: "__PI_APP_TEST_HOOKS" in globalThis,
    }));
    writeFileSync(join(dir, file), JSON.stringify(doctor));
    expect(doctor).toMatchObject({
      path: resolve("apps/desktop"),
      profile,
      visible: true,
      test: null,
      hooks: false,
    });
    return page;
  }
  try {
    let page = await ready("doctor.json");
    async function restart() {
      const pid = app.electronApp.process().pid;
      await app.close();
      app = await launch();
      page = await ready("restart-doctor.json");
      expect(app.electronApp.process().pid).not.toBe(pid);
      return page;
    }
    if (candidate) {
      await page.keyboard.press(desktopShortcut(","));
      await page
        .getByRole("navigation", { name: "Settings sections" })
        .getByRole("button", { name: "Prompts", exact: true })
        .click();
      await page.getByLabel("Action", { exact: true }).selectOption({ label: "Start task" });
      const editor = page.getByRole("textbox", { name: / prompt$/ });
      await expect(editor).toHaveValue(DEFAULT_SUGGESTION_PROMPTS.start);
      await editor.fill(candidate);
      const save = page.getByRole("button", { name: "Save prompts" });
      await save.click();
      await expect(save).toBeDisabled();
      await page.getByRole("button", { name: "Back to app" }).click();
    }
    await openNewThreadSurface(page);
    if (config.workflow) {
      const began = Date.now();
      try {
        const status = await runWorkflow(
          page,
          cwd,
          dir,
          budget,
          config.maintainFirst,
          config.tasks[0] === sustainedList.id ? restart : undefined,
        );
        return { status, elapsed: Date.now() - began };
      } finally {
        if (await page.getByRole("button", { name: "Stop run" }).isVisible())
          await page.getByRole("button", { name: "Stop run" }).click();
        await page.screenshot({ path: join(dir, "result.png") });
      }
    }
    await page.getByRole("button", { name: "Create task", exact: true }).click();
    await page.getByRole("textbox", { name: "Task", exact: true }).fill(prompt);
    const start = Date.now();
    let status = "error";
    await page.getByRole("button", { name: "Start task", exact: true }).click();
    const stop = page.getByRole("button", { name: "Stop run" });
    await expect(page.locator(".timeline-item--user").last()).toContainText(prompt);
    await expect(stop).toBeVisible();
    try {
      await stop.waitFor({ state: "hidden", timeout: Math.max(1, budget - (Date.now() - start)) });
      status = "finished";
    } catch (error) {
      if (Date.now() - start < budget - 50) throw error;
      status = "timeout";
      await stop.click();
    }
    const elapsed = Date.now() - start;
    await page.screenshot({ path: join(dir, "result.png") });
    return { status, elapsed };
  } finally {
    await app.close();
  }
}

for (let trial = 1; trial <= config.trials; trial++) {
  for (const [index, id] of selected.entries()) {
    const task = [readingList, sustainedList, ...tasks].find((t) => t.id === id)!;
    const prompt = config.workflow
      ? ""
      : config.example
        ? task.prompt + " " + task.example
        : task.prompt;
    const arms: string[] = [...config.arms];
    if ((trial + index) % 2 === 0) arms.reverse();
    for (const arm of arms) {
      const candidate = arm === "candidate" ? config.candidate : undefined;
      test(`${id} ${arm} ${trial}`, async () => {
        test.setTimeout(budget * (config.workflow ? config.stages.length * 15 : 1) + 90000);
        const dir = join(out!, `${id}-${arm}-${trial}`);
        mkdirSync(dir);
        const profile = mkdtempSync(join(tmpdir(), "pi-eval-profile-"));
        const agent = prepareAgent(profile);
        const cwd = realpathSync(mkdtempSync(join(tmpdir(), "pi-eval-task-")));
        await initGitRepo(cwd);
        function seed(files: Record<string, string>) {
          for (const [file, text] of Object.entries(files)) writeFileSync(join(cwd, file), text);
        }
        seed(task.files);
        await commitAllInGitRepo(cwd, "fixture");
        seed(task.dirty ?? {});
        let status = "error";
        const start = Date.now();
        let elapsed = 0;
        try {
          if (arm === "pi") {
            status = await stock(cwd, agent, prompt);
            elapsed = Date.now() - start;
          } else {
            ({ status, elapsed } = await desktop(cwd, agent, profile, prompt, dir, candidate));
          }
        } catch (error) {
          status = "error";
          throw error;
        } finally {
          const sessions = readdirSync(agent, { recursive: true, encoding: "utf8" }).filter(
            (file) => file.endsWith(".jsonl") && file.startsWith("sessions"),
          );
          const entries = sessions.flatMap((file) =>
            readFileSync(join(agent, file), "utf8")
              .trim()
              .split("\n")
              .filter(Boolean)
              .map((line) => JSON.parse(line)),
          );
          writeFileSync(
            join(dir, "trace.jsonl"),
            entries.map((e) => JSON.stringify(e)).join("\n"),
            { mode: 0o600 },
          );
          const metrics = measure(entries, provider, model, thinking);
          if (arm !== "pi" && status === "finished") {
            const approvals: string[] = config.workflow
              ? JSON.parse(readFileSync(join(dir, "workflow.json"), "utf8"))
                  .filter((e: { event: string }) => e.event === "graded")
                  .map((e: { approved: string }) => e.approved)
              : [prompt];
            const actual = entries
              .filter((e) => e.type === "message" && e.message.role === "user")
              .map((e) => e.message.content[0]?.text)
              .filter((text) => text?.includes("\n\nApproved task\n\n"));
            if (
              actual.length !== approvals.length ||
              approvals.some(
                (text, i) =>
                  actual[i] !== approvedTask(candidate ?? DEFAULT_SUGGESTION_PROMPTS.start, text),
              )
            ) {
              console.error("Start task message did not match the assigned prompt");
              status = "error";
            }
          }
          if (
            config.workflow &&
            status === "finished" &&
            entries.filter((e) => e.type === "session").length !== 1
          )
            status = "error";
          const result = score(task, cwd, metrics, status);
          status = result.status;
          const row = { id, arm, trial, cwd, elapsed, ...metrics, ...result };
          writeFileSync(join(dir, "result.json"), JSON.stringify(row, null, 2));
          console.log(row);
        }
        expect(status).not.toBe("error");
      });
    }
  }
}
