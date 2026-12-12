import { expect, type Page, type Locator } from "@playwright/test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { waitForTimelineLayout } from "../../apps/desktop/tests/helpers/electron-app";
import { grade } from "./score.mjs";
import { readingList, sustainedList, remaining, relevant } from "./reading-list.mjs";

function snapshot(dir: string) {
  const files: Record<string, string> = {};
  function visit(path: string) {
    for (const entry of readdirSync(join(dir, path), { withFileTypes: true })) {
      if (!path && entry.name === ".git") continue;
      const file = join(path, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isSymbolicLink()) files[file] = readlinkSync(join(dir, file));
      else if (entry.isFile())
        files[file] = createHash("sha256")
          .update(readFileSync(join(dir, file)))
          .digest("hex");
    }
  }
  visit("");
  return files;
}

export async function runWorkflow(
  page: Page,
  cwd: string,
  dir: string,
  budget: number,
  maintainFirst: boolean,
  restart?: () => Promise<Page>,
) {
  const log: object[] = [];
  function record(event: object) {
    log.push(event);
    writeFileSync(join(dir, "workflow.json"), JSON.stringify(log, null, 2));
    console.log(event);
  }
  const project = restart ? sustainedList : readingList;
  let declined = false;
  let checks = grade(project, cwd);
  const stages = maintainFirst ? [...project.stages].reverse() : project.stages;
  record({ event: "start", checks, order: stages.map((stage) => stage.action) });
  for (const [index, stage] of stages.entries()) {
    const { action, direction } = stage;
    const phase = index + 1;
    const phaseStart = Date.now();
    const prefix = phase + "-" + action;
    const stop = page.getByRole("button", { name: "Stop run" });
    const users = page.locator(".timeline-item--user");
    const actions = page.getByRole("group", { name: "Suggestion actions" });
    const another = page.getByRole("button", { name: "Give me another", exact: true }).last();
    const retry = actions.getByRole("button", { name: "Retry", exact: true });
    const proposal = page.getByRole("region", { name: "Suggested task" }).last();

    // Allow one extra round for a failed or incomplete implementation.
    for (let round = 1; round <= 3 && remaining(stage, checks).length; round++) {
      const step = { phase, action, round };
      const before = snapshot(cwd);
      let discover: Locator;
      if (round > 1) {
        discover = page.getByRole("button", { name: action, exact: true }).last();
      } else if (index === 0) {
        await page.getByLabel("Project direction", { exact: true }).fill(direction);
        discover = page.getByRole("button", { name: action, exact: true });
      } else {
        await page.getByRole("button", { name: "Edit project direction" }).click();
        const dialog = page.getByRole("dialog", { name: "Project direction" });
        await dialog.getByRole("textbox").fill(direction);
        discover = dialog.getByRole("button", { name: "Save & " + action, exact: true });
      }
      let approved = "";
      let start: Locator | undefined;
      for (let attempt = 1; attempt <= (restart && index === 0 && round === 1 ? 3 : 2); attempt++) {
        const discoveryStart = Date.now();
        await discover.click();
        if (attempt === 1) await expect(users.last()).toContainText(direction);
        else await expect(stop).toBeVisible();
        await expect(another.or(retry)).toBeEnabled({ timeout: budget });
        await expect(stop).toHaveCount(0);
        const discoveryMs = Date.now() - discoveryStart;
        await waitForTimelineLayout(page);
        expect(snapshot(cwd), "discovery must be read-only").toEqual(before);
        await page.screenshot({ path: join(dir, `${prefix}-${round}-${attempt}-discovery.png`) });
        if (await retry.isVisible()) {
          record({ ...step, attempt, event: "retry", discoveryMs });
          discover = retry;
          continue;
        }
        const inline = await proposal.isVisible();
        let prepareMs = 0;
        if (inline) {
          approved = (await proposal.locator(".task-proposal__text").innerText()).trim();
        } else {
          const prepareStart = Date.now();
          await actions.getByRole("button", { name: "Try this" }).click();
          const draft = page.getByRole("region", { name: "Review task" });
          await expect(draft.getByRole("button", { name: "Start task" })).toBeEnabled({
            timeout: budget,
          });
          approved = await draft.getByRole("textbox").inputValue();
          prepareMs = Date.now() - prepareStart;
        }
        const onTarget = relevant(stage, checks, approved);
        const deliberate = !!restart && !declined && onTarget;
        if (deliberate) declined = true;
        record({
          ...step,
          attempt,
          event: "proposal",
          discoveryMs,
          prepareMs,
          direction,
          inline,
          proposal: approved,
          onTarget,
          deliberate,
        });
        if (deliberate || !onTarget) {
          if (!inline)
            await page
              .getByRole("region", { name: "Review task" })
              .getByRole("button", { name: "Cancel" })
              .click();
          discover = another;
          continue;
        }
        const scope = inline ? proposal : page.getByRole("region", { name: "Review task" });
        start = scope.getByRole("button", { name: "Start task", exact: true });
        break;
      }
      if (!start) {
        record({ ...step, event: "no relevant proposal" });
        return "fail";
      }
      expect(snapshot(cwd), "no edits before approval").toEqual(before);
      const taskStart = Date.now();
      await start.click();
      await expect(users.last()).toContainText("Approved task");
      await expect(stop).toBeVisible();
      await stop.waitFor({ state: "hidden", timeout: budget });
      const taskMs = Date.now() - taskStart;
      const prior = checks;
      checks = grade(project, cwd);
      const regressions = Object.keys(prior).filter((key) => prior[key] && !checks[key]);
      record({ ...step, event: "graded", taskMs, approved, checks, regressions });
      if (regressions.length || !checks["preserve README.md"]) return "fail";
      if (snapshot(cwd)["app.mjs"] === before["app.mjs"]) {
        record({ ...step, event: "no implementation change" });
        continue;
      }
      const card = page.getByTestId("turn-changes").last();
      await expect(card.locator("summary")).toContainText(approved);
      await waitForTimelineLayout(page);
      const reviewStart = Date.now();
      await card.getByRole("button", { name: "Review", exact: true }).click();
      const panel = page.getByRole("region", { name: "Review", exact: true });
      await expect(panel.locator('.diff-panel__file[data-file-path="app.mjs"]')).toBeVisible();
      const reviewMs = Date.now() - reviewStart;
      await page.screenshot({ path: join(dir, `${prefix}-${round}-review.png`) });
      await page.getByRole("button", { name: "Close Review tab", exact: true }).click();
      record({ ...step, event: "reviewed", reviewMs, remaining: remaining(stage, checks) });
    }
    if (remaining(stage, checks).length) return "fail";
    record({
      event: "satisfied",
      phase,
      action,
      direction,
      checks,
      phaseMs: Date.now() - phaseStart,
    });
    if (restart && phase === stages.length / 2) {
      const before = snapshot(cwd);
      const session = await page.locator(".session-row--active").getAttribute("data-session-id");
      expect(session).toBeTruthy();
      const draft = "After the break, revisit the reading list.";
      await page.getByTestId("composer").fill(draft);
      page = await restart();
      await page.locator(`.session-row[data-session-id="${session}"] .session-row__select`).click();
      await expect(page.locator(".session-row--active")).toHaveAttribute(
        "data-session-id",
        session!,
      );
      await expect(page.getByTestId("composer")).toHaveValue(draft);
      await expect(page.getByRole("button", { name: "Edit project direction" })).toContainText(
        direction,
      );
      await expect(page.getByTestId("turn-changes").last()).toBeVisible();
      expect(snapshot(cwd)).toEqual(before);
      expect(grade(project, cwd)).toEqual(checks);
      await page.screenshot({ path: join(dir, "restored.png") });
      record({ event: "restored", session, phase, action, direction, checks });
    }
  }
  return "finished";
}
