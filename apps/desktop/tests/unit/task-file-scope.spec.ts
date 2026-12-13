import { expect, test } from "@playwright/test";

import {
  taskFileEntries,
  taskFileScopeLabel,
} from "../../src/features/conversation/task-file-scope";

test("typed entries become project-relative paths, each granted once", () => {
  expect(taskFileEntries(" src/a.ts\nsrc/b.ts\n src/a.ts \n")).toEqual(["src/a.ts", "src/b.ts"]);
});

test("an empty list keeps the task ordinary and says so", () => {
  expect(taskFileEntries("  \n ")).toEqual([]);
  expect(taskFileScopeLabel([])).toMatch(/Workspace access may include shell/);
});

test("the draft describes the files the task may read and edit", () => {
  const files = taskFileEntries("src/a.ts\nsrc/b.ts");
  expect(taskFileScopeLabel(files)).toBe(
    "Read and edit only these 2 files. No shell or other tools.",
  );
  expect(taskFileScopeLabel(taskFileEntries("src/a.ts"))).toBe(
    "Read and edit only this file. No shell or other tools.",
  );
});
