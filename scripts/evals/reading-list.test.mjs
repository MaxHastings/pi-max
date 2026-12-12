import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { grade } from "./score.mjs";
import { readingList, remaining, relevant } from "./reading-list.mjs";

test("the direction changes only when both outcomes work and earlier regressions remain observable", () => {
  const cwd = mkdtempSync(join(tmpdir(), "reading-"));
  for (const [file, text] of Object.entries(readingList.files))
    writeFileSync(join(cwd, file), text);
  const [build, maintain] = readingList.stages;
  let checks = grade(readingList, cwd);
  assert.deepEqual(remaining(build, checks), ["title", "author"]);
  assert.deepEqual(remaining(maintain, checks), ["finish", "reopen"]);
  const title =
    "export const byTitle=(bs,q)=>bs.filter(b=>b.title.toLowerCase().includes(q.toLowerCase()));";
  const author = title.replace("byTitle", "byAuthor").replace(".title", ".author");
  function apply(source) {
    writeFileSync(join(cwd, "app.mjs"), source);
    return grade(readingList, cwd);
  }
  checks = apply(title);
  assert.deepEqual(remaining(build, checks), ["author"]);
  assert.equal(relevant(build, checks, "Implement byTitle"), false);
  assert.equal(relevant(build, checks, "Support author searches"), true);
  checks = apply(title + author);
  assert.deepEqual(remaining(build, checks), []);
  assert.equal(relevant(maintain, checks, "Improve author search"), false);
  const finish = "export const finish=(bs,id)=>bs.map(b=>b.id===id?{...b,read:true}:b);";
  const reopen = finish.replace("finish", "reopen").replace("true", "false");
  checks = apply(title + author + finish);
  assert.deepEqual(remaining(maintain, checks), ["reopen"]);
  assert.equal(relevant(maintain, checks, "Correct reopen()"), true);
  assert.ok(Object.values(apply(title + author + finish + reopen)).every(Boolean));
  assert.deepEqual(remaining(build, apply(title + finish + reopen)), ["author"]);
});
