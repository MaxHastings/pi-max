import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function armsFor(config) {
  return config.candidate ? ["pi-max", "candidate"] : ["pi", "pi-max"];
}

export function report(dir) {
  const read = (file) => JSON.parse(readFileSync(file, "utf8"));
  const config = read(join(dir, "config.json"));
  const rows = [];
  const arms = armsFor(config);
  for (let trial = 1; trial <= config.trials; trial++) {
    for (const id of config.tasks) {
      for (const arm of arms) {
        const file = join(dir, `${id}-${arm}-${trial}`, "result.json");
        const row = existsSync(file) ? read(file) : { id, trial, arm, status: "missing" };
        rows.push(row);
      }
    }
  }
  const summary = arms.map((arm) => {
    const runs = rows.filter((r) => r.arm === arm);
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
  console.table(summary);
  writeFileSync(join(dir, "report.json"), JSON.stringify({ config, summary, rows }, null, 2));
  return rows.every((r) => r.status === "pass");
}
if (import.meta.main && !report(process.argv[2])) process.exitCode = 1;
