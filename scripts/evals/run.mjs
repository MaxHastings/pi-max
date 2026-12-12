import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, isAbsolute } from "node:path";
import { parseArgs } from "node:util";
import { readingList, sustainedList } from "./reading-list.mjs";
import { tasks } from "./tasks.mjs";
import { report } from "./report.mjs";

const { values } = parseArgs({
  options: {
    suite: { type: "string", default: "workflow" },
    task: { type: "string" },
    trials: { type: "string", default: "1" },
    seconds: { type: "string", default: "120" },
    example: { type: "boolean" },
    candidate: { type: "string" },
    list: { type: "boolean" },
    "maintain-first": { type: "boolean" },
  },
});
if (values.list) {
  console.table(
    [readingList, sustainedList, ...tasks].map(({ id, category, commit }) => ({
      id,
      category,
      commit,
    })),
  );
  process.exit(0);
}
const project = [readingList, sustainedList].find((t) =>
  values.task ? values.task === t.id : values.suite === t.category,
);
const workflow = !!project;
if (values["maintain-first"] && !workflow)
  throw Error("--maintain-first requires the workflow suite");
const selected = project
  ? [project]
  : tasks.filter((task) => {
      if (values.task) return task.id === values.task;
      if (values.suite === "examples") return !!task.example;
      if (values.suite === "pilot")
        return [
          "dirty-draft",
          "command-counts",
          "review-steer",
          "stale-write",
          "false-alarm",
        ].includes(task.id);
      return values.suite === "engineering" || task.category === values.suite;
    });
if (!selected.length) throw Error("Unknown task or suite. See pnpm eval:run --list");
if (values.example && selected.some((t) => !t.example))
  throw Error("Use --example with --suite examples");
const candidate =
  values.candidate === undefined ? undefined : readFileSync(values.candidate, "utf8").trim();
if (candidate === "") throw Error("Candidate Start task prompt is empty");
const trials = Number(values.trials);
const seconds = Number(values.seconds);
if (!Number.isSafeInteger(trials) || trials < 1 || !Number.isSafeInteger(seconds) || seconds < 1)
  throw Error("Trials and seconds must be positive integers");
const {
  PI_APP_REAL_AUTH_SOURCE_DIR: source,
  PI_GUI_PROVIDER: provider,
  PI_GUI_MODEL: model,
} = process.env;
if (process.env.PI_APP_REAL_AUTH !== "1" || !source || !isAbsolute(source) || !provider || !model)
  throw Error(
    "Set PI_APP_REAL_AUTH=1, PI_APP_REAL_AUTH_SOURCE_DIR (absolute), PI_GUI_PROVIDER and PI_GUI_MODEL",
  );
const auth = JSON.parse(readFileSync(join(source, "auth.json"), "utf8"));
if (
  !auth[provider] &&
  !JSON.parse(readFileSync(join(source, "models.json"), "utf8")).providers?.[provider]?.apiKey
)
  throw Error("Missing selected provider credentials");
const root = resolve(".artifacts/evals");
mkdirSync(root, { recursive: true });
const out = mkdtempSync(join(root, "run-"));
const config = {
  provider,
  model,
  thinking: "low",
  trials,
  seconds,
  example: !!values.example,
  candidate,
  workflow,
  stages: project?.stages.map((s) => s.action),
  maintainFirst: !!values["maintain-first"],
  arms: candidate ? ["pi-max", "candidate"] : workflow ? ["pi-max"] : ["pi", "pi-max"],
  tasks: selected.map((t) => t.id),
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  node: process.version,
  pi: JSON.parse(readFileSync("node_modules/@earendil-works/pi-coding-agent/package.json", "utf8"))
    .version,
};
console.log(out, config);
writeFileSync(join(out, "config.json"), JSON.stringify(config, null, 2));
const pnpm = resolve("node_modules/pnpm/bin/pnpm.cjs");
execFileSync(process.execPath, [pnpm, "--filter", "@pi-gui/desktop", "build"], {
  stdio: "inherit",
});
const run = spawnSync(
  process.execPath,
  [
    pnpm,
    "exec",
    "playwright",
    "test",
    "-c",
    "scripts/evals/playwright.config.ts",
    "--output",
    join(out, "playwright"),
  ],
  { stdio: "inherit", env: { ...process.env, EVAL_DIR: out } },
);
const ok = report(out);
if (!ok || run.status !== 0) process.exitCode = 1;
