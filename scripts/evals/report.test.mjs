import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { report } from "./report.mjs";

test("an incomplete comparison keeps all planned trials and separates errors from failures", (t) => {
  t.mock.method(console, "table", () => {});
  const dir = mkdtempSync(join(tmpdir(), "eval-report-"));
  writeFileSync(join(dir, "config.json"), JSON.stringify({ tasks: ["a", "b"], trials: 2 }));
  for (const [id, arm, status] of [
    ["a", "pi", "pass"],
    ["a", "pi-max", "error"],
    ["b", "pi", "timeout"],
    ["b", "pi-max", "fail"],
  ]) {
    const folder = join(dir, `${id}-${arm}-1`);
    mkdirSync(folder);
    writeFileSync(join(folder, "result.json"), JSON.stringify({ id, arm, trial: 1, status }));
  }
  assert.equal(report(dir), false);
  const { summary, rows } = JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
  assert.equal(rows.length, 8);
  assert.deepEqual(
    summary.map((r) => [r.pass, r.fail, r.error, r.timeout, r.missing]),
    [
      [1, 0, 0, 1, 2],
      [0, 1, 1, 0, 2],
    ],
  );
});

test("compares the same task and trial across desktop prompts, excluding incomplete pairs", (t) => {
  t.mock.method(console, "table", () => {});
  const dir = mkdtempSync(join(tmpdir(), "eval-pairs-"));
  const arms = ["pi-max", "candidate"];
  const trials = [
    ["pass", "pass"],
    ["fail", "pass"],
    ["pass", "fail"],
    ["fail", "fail"],
    ["timeout", "pass"],
    ["pass", "error"],
  ];
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify({ tasks: ["a"], trials: trials.length, arms }),
  );
  for (const [i, statuses] of trials.entries()) {
    for (const [j, arm] of arms.entries()) {
      const folder = join(dir, `a-${arm}-${i + 1}`);
      mkdirSync(folder);
      writeFileSync(
        join(folder, "result.json"),
        JSON.stringify({ id: "a", arm, trial: i + 1, status: statuses[j] }),
      );
    }
  }
  assert.equal(report(dir), false);
  const { pairs, summary } = JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
  assert.deepEqual(
    summary.map((r) => r.arm),
    arms,
  );
  assert.deepEqual(pairs, {
    bothPass: 1,
    "pi-max only": 1,
    "candidate only": 1,
    bothFail: 1,
    incomplete: 2,
  });
});

test("a partial journey distinguishes a declined proposal from a regression after approval", (t) => {
  t.mock.method(console, "table", () => {});
  const dir = mkdtempSync(join(tmpdir(), "eval-journey-"));
  const config = {
    workflow: true,
    stages: ["Maintain", "Build", "Maintain"],
    tasks: ["a"],
    arms: ["pi-max"],
    trials: 1,
  };
  const folder = join(dir, "a-pi-max-1");
  mkdirSync(folder);
  writeFileSync(
    join(folder, "trace.jsonl"),
    JSON.stringify({ type: "message", message: { role: "user" } }),
  );
  writeFileSync(join(dir, "config.json"), JSON.stringify(config));
  writeFileSync(
    join(folder, "workflow.json"),
    JSON.stringify([
      { phase: 1, action: "Maintain", event: "retry", discoveryMs: 5 },
      {
        phase: 1,
        action: "Maintain",
        event: "proposal",
        onTarget: true,
        deliberate: true,
        discoveryMs: 10,
        prepareMs: 2,
      },
      {
        phase: 1,
        action: "Maintain",
        event: "proposal",
        onTarget: true,
        discoveryMs: 15,
        prepareMs: 0,
      },
      { phase: 1, action: "Maintain", event: "graded", regressions: [], taskMs: 30 },
      { phase: 1, action: "Maintain", event: "reviewed", reviewMs: 4 },
      { phase: 1, action: "Maintain", event: "satisfied", phaseMs: 90 },
      { phase: 2, action: "Build", event: "graded", regressions: ["finish"] },
    ]),
  );
  assert.equal(report(dir), false);
  const { pairs, directions, rows } = JSON.parse(readFileSync(join(dir, "report.json"), "utf8"));
  assert.equal(rows[0].turns[0].stop, "incomplete");
  assert.equal(directions[0].retries, 1);
  assert.equal(directions[0].discoveryMs, 30);
  assert.equal(directions[0].prepareMs, 2);
  assert.equal(directions[0].taskMs, 30);
  assert.equal(directions[0].reviewMs, 4);
  assert.equal(directions[0].phaseMs, 90);
  assert.equal(directions[1].taskMs, null);
  assert.equal(directions[1].phaseMs, null);
  assert.equal(pairs, undefined);
  assert.deepEqual(
    directions.map((d) => [d.action, d.declined, d.graded, d.reviewed, d.regressions, d.satisfied]),
    [
      ["Maintain", 1, 1, 1, 0, true],
      ["Build", 0, 1, 0, 1, false],
      ["Maintain", 0, 0, 0, 0, false],
    ],
  );
});
