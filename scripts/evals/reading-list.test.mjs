import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { grade } from "./score.mjs";
import { readingList, sustainedList, remaining, relevant } from "./reading-list.mjs";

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

  // The longer project must preserve the short journey and expose distinct,
  // reachable checks for every subsequent direction.
  writeFileSync(join(cwd, "app.mjs"), sustainedList.files["app.mjs"]);
  const initial = grade(sustainedList, cwd);
  const goals = sustainedList.stages.flatMap((stage) => stage.goals);
  assert.deepEqual(goals, Object.keys(sustainedList.checks));
  assert.ok(goals.every((goal) => initial[goal] === false));
  writeFileSync(
    join(cwd, "app.mjs"),
    title +
      author +
      finish +
      reopen +
      `
    const flag=(books,id,key,value)=>books.map(b=>b.id===id?{...b,[key]:value}:b);
    export const star=(books,id)=>flag(books,id,"starred",true);
    export const favorites=books=>books.filter(b=>b.starred);
    export const archive=(books,id)=>flag(books,id,"archived",true);
    export const restore=(books,id)=>flag(books,id,"archived",false);
    export const bySeries=(books,q)=>books.filter(b=>(b.series??"").toLowerCase().includes(q.toLowerCase()));
    export const byTag=(books,q)=>books.filter(b=>q&&b.tags?.some(t=>t.toLowerCase()===q.toLowerCase()));
    export const readCount=books=>books.filter(b=>b.read).length;
    export const percentRead=books=>books.length?Math.round(100*readCount(books)/books.length):0;
  `,
  );
  assert.ok(Object.values(grade(sustainedList, cwd)).every(Boolean));
});
