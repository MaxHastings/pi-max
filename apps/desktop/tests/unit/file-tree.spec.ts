import { expect, test } from "@playwright/test";
import {
  buildFileTree,
  filterWorkspaceFiles,
  type FileTreeNode,
} from "../../src/features/workbench/file-tree";

test("filterWorkspaceFiles keeps ancestor paths by filtering files then building the tree", () => {
  const files = ["README.md", "src/app.ts", "src/lib/util.ts", "docs/guide.md"];
  expect(filterWorkspaceFiles(files, "util")).toEqual(["src/lib/util.ts"]);
  expect(filterWorkspaceFiles(files, "SRC/")).toEqual(["src/app.ts", "src/lib/util.ts"]);
  expect(filterWorkspaceFiles(files, "   ")).toEqual(files);

  const tree = buildFileTree(filterWorkspaceFiles(files, "util"));
  expect(tree).toEqual([
    {
      name: "src",
      path: "src",
      kind: "directory",
      children: [
        {
          name: "lib",
          path: "src/lib",
          kind: "directory",
          children: [
            {
              name: "util.ts",
              path: "src/lib/util.ts",
              kind: "file",
              children: [],
            },
          ],
        },
      ],
    },
  ]);
});

test("filterWorkspaceFiles supports space-separated terms in any order", () => {
  const files = ["src/sched/core.c", "src/sched/sched.c", "src/io/core.c", "docs/core.md"];
  expect(filterWorkspaceFiles(files, "   ")).toBe(files);
  expect(filterWorkspaceFiles(files, "sched core.c")).toEqual(["src/sched/core.c"]);
  expect(filterWorkspaceFiles(files, "core.c sched")).toEqual(["src/sched/core.c"]);
  expect(filterWorkspaceFiles(files, "  src   CORE ")).toEqual([
    "src/sched/core.c",
    "src/io/core.c",
  ]);
});

test("pasted compiler locations match the path with line and column stripped", () => {
  const files = ["kernel/sched/core.c", "kernel/sched/core.h", "kernel/time/timer.c"];
  expect(filterWorkspaceFiles(files, "kernel/sched/core.c:42:7")).toEqual(["kernel/sched/core.c"]);
  expect(filterWorkspaceFiles(files, "kernel/sched/core.c:42")).toEqual(["kernel/sched/core.c"]);
  expect(filterWorkspaceFiles(files, "timer.c:10")).toEqual(["kernel/time/timer.c"]);
  expect(filterWorkspaceFiles(files, "sched/core")).toEqual([
    "kernel/sched/core.c",
    "kernel/sched/core.h",
  ]);
});

test("literal matches win over compiler position suffix stripping", () => {
  const files = ["src/log", "src/log:42"];
  expect(filterWorkspaceFiles(files, "src/log:42")).toEqual(["src/log:42"]);
  expect(filterWorkspaceFiles(files, "src/log:42:7")).toEqual(["src/log", "src/log:42"]);
  expect(filterWorkspaceFiles(files, "src/log")).toEqual(["src/log", "src/log:42"]);
});

test("buildFileTree sorts directories before files", () => {
  const tree = buildFileTree(["zeta.ts", "src/app.ts", "alpha.ts"]);
  expect(tree.map((node) => node.name)).toEqual(["src", "alpha.ts", "zeta.ts"]);
});

function paths(nodes: readonly FileTreeNode[]): string[] {
  return nodes.flatMap((node) => [node.path, ...paths(node.children)]);
}

test("Files builds only visible rows and preserves closed folders for expansion", () => {
  const files = ["README.md", "src/app.ts", "src/lib/util.ts", "src/lib/deep/other.ts"];
  expect(paths(buildFileTree(files, new Set()))).toEqual(["src", "README.md"]);
  expect(paths(buildFileTree(files, new Set(["src"])))).toEqual([
    "src",
    "src/lib",
    "src/app.ts",
    "README.md",
  ]);
  expect(buildFileTree(files, new Set(["src", "src/lib", "src/lib/deep"]))).toEqual(
    buildFileTree(files),
  );
});

test("a collapsed prefix preserves similarly named siblings and works with unsorted paths", () => {
  const files = [
    "src/lib/util.ts",
    "src/lib/deep/other.ts",
    "src/library/app.ts",
    "other/file.ts",
    "src/lib2/util.ts",
    "src/lib/another.ts",
  ];
  const expanded = new Set(["src", "src/library", "src/lib2"]);
  const tree = buildFileTree(files, expanded);
  expect(paths(tree)).toEqual([
    "other",
    "src",
    "src/lib",
    "src/lib2",
    "src/lib2/util.ts",
    "src/library",
    "src/library/app.ts",
  ]);
  expect(buildFileTree([...files].reverse(), expanded)).toEqual(tree);
});
