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
