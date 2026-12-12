import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { traceTurns } from "./turns.mjs";

function total(events, field) {
  if (!events.length || events.some((e) => !Number.isFinite(e[field]))) return null;
  return events.reduce((ms, e) => ms + e[field], 0);
}

export function report(dir) {
  const read = (file) => JSON.parse(readFileSync(file, "utf8"));
  const config = read(join(dir, "config.json"));
  const rows = [];
  const directions = [];
  const arms = config.arms ?? ["pi", "pi-max"];
  const pairs =
    arms.length === 2
      ? {
          bothPass: 0,
          [arms[0] + " only"]: 0,
          [arms[1] + " only"]: 0,
          bothFail: 0,
          incomplete: 0,
        }
      : undefined;
  for (let trial = 1; trial <= config.trials; trial++) {
    for (const id of config.tasks) {
      const pair = arms.map((arm) => {
        const folder = join(dir, `${id}-${arm}-${trial}`);
        const file = join(folder, "result.json");
        if (config.workflow) {
          const path = join(folder, "workflow.json");
          const events = existsSync(path) ? read(path) : [];
          const order = [...(config.stages ?? ["Build", "Maintain"])];
          if (config.maintainFirst) order.reverse();
          for (const [index, action] of order.entries()) {
            const steps = events.filter((e) =>
              e.phase === undefined ? e.action === action : e.phase === index + 1,
            );
            const graded = steps.filter((e) => e.event === "graded");
            const proposals = steps.filter((e) => e.event === "proposal");
            const reviewed = steps.filter((e) => e.event === "reviewed");
            const attempts = steps.filter((e) => e.event === "retry" || e.event === "proposal");
            const satisfied = steps.find((e) => e.event === "satisfied");
            directions.push({
              id,
              arm,
              trial,
              phase: index + 1,
              action,
              proposals: proposals.length,
              retries: attempts.length - proposals.length,
              declined: steps.filter((e) => e.onTarget === false || e.deliberate).length,
              graded: graded.length,
              reviewed: reviewed.length,
              regressions: graded.flatMap((e) => e.regressions).length,
              satisfied: !!satisfied,
              discoveryMs: total(attempts, "discoveryMs"),
              prepareMs: total(proposals, "prepareMs"),
              taskMs: total(graded, "taskMs"),
              reviewMs: total(reviewed, "reviewMs"),
              phaseMs: satisfied?.phaseMs ?? null,
            });
          }
        }
        const row = existsSync(file) ? read(file) : { id, trial, arm, status: "missing" };
        if (row.id !== id || row.trial !== trial || row.arm !== arm)
          throw Error("Mismatched trial in " + file);
        const trace = join(folder, "trace.jsonl");
        if (existsSync(trace)) row.turns = traceTurns(trace);
        return row;
      });
      rows.push(...pair);
      if (!pairs) continue;
      if (pair.some((r) => r.status !== "pass" && r.status !== "fail")) {
        pairs.incomplete++;
      } else {
        const passed = pair.filter((r) => r.status === "pass");
        if (passed.length === 2) pairs.bothPass++;
        else if (!passed.length) pairs.bothFail++;
        else pairs[passed[0].arm + " only"]++;
      }
    }
  }
  const summary = arms.map((arm) => {
    const runs = rows.filter((r) => r.arm === arm);
    const turns = runs.flatMap((r) => r.turns ?? []);
    const count = (status) => runs.filter((r) => r.status === status).length;
    const sum = (key) => runs.reduce((s, r) => s + (r[key] ?? 0), 0);
    return {
      arm,
      planned: runs.length,
      pass: count("pass"),
      fail: count("fail"),
      timeout: count("timeout"),
      error: count("error"),
      missing: count("missing"),
      seconds: Math.round(sum("elapsed") / 1000),
      tools: sum("tools"),
      toolErrors: sum("toolErrors"),
      repeats: sum("repeats"),
      tracedTurns: turns.length,
      repeatedFailures: total(turns, "repeatedFailures"),
      successfulRetries: total(turns, "successfulRetries"),
      overlappingReads: total(turns, "overlappingReads"),
      priorTurnReads: total(turns, "priorTurnReads"),
      tokens: sum("tokens"),
    };
  });
  console.table(
    rows.map(({ id, arm, trial, status, elapsed, tools, tokens, checks }) => ({
      id,
      arm,
      trial,
      status,
      elapsed,
      tools,
      tokens,
      failed: Object.entries(checks ?? {})
        .filter(([, v]) => !v)
        .map(([k]) => k)
        .join(", "),
    })),
  );
  if (directions.length) console.table(directions);
  console.table(summary);
  if (pairs) console.table([pairs]);
  writeFileSync(
    join(dir, "report.json"),
    JSON.stringify({ config, summary, pairs, directions, rows }, null, 2),
  );
  return rows.every((r) => r.status === "pass");
}
if (import.meta.main && !report(process.argv[2])) process.exitCode = 1;
