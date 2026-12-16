import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  applyTextFileStandards,
  compileEditorConfigGlob,
  normalizeWorkspaceWriteContent,
} from "../dist/write-conformance.js";

await test("EditorConfig globs match basenames, braces, wildcards, and anchored paths", () => {
  assert.equal(compileEditorConfigGlob("*.{ts,mjs}").test("scripts/check.mjs"), true);
  assert.equal(compileEditorConfigGlob("*.{ts,mjs}").test("scripts/check.py"), false);
  assert.equal(compileEditorConfigGlob("src/*.rs").test("src/board.rs"), true);
  assert.equal(compileEditorConfigGlob("src/*.rs").test("src/nested/board.rs"), false);
  assert.equal(compileEditorConfigGlob("src/**/*.rs").test("src/nested/board.rs"), true);
  assert.equal(compileEditorConfigGlob("*").test("a/b/c.txt"), true);
});

await test("Rust workspace adds POSIX trailing newline to .rs writes so cargo fmt passes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-write-rust-"));
  await writeFile(join(dir, "Cargo.toml"), '[package]\nname = "hello"\n', "utf8");
  const normalized = await normalizeWorkspaceWriteContent(
    dir,
    "src/board.rs",
    'pub struct Board;\nfn main() {\n    println!("hi");\n}',
  );
  assert.equal(normalized, 'pub struct Board;\nfn main() {\n    println!("hi");\n}\n');
});

await test("Prettier workspace enforces endOfLine and trailing newline on supported files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-write-prettier-"));
  await writeFile(join(dir, ".prettierrc.json"), JSON.stringify({ endOfLine: "lf" }), "utf8");
  const normalized = await normalizeWorkspaceWriteContent(
    dir,
    "scripts/check.mjs",
    "export const ok = true;\r\nconsole.log(ok);",
  );
  assert.equal(normalized, "export const ok = true;\nconsole.log(ok);\n");
});

await test(".editorconfig takes precedence over toolchain defaults, including opting out", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-write-editorconfig-"));
  await writeFile(join(dir, "Cargo.toml"), '[package]\nname = "demo"\n', "utf8");
  await writeFile(
    join(dir, ".editorconfig"),
    [
      "root = true",
      "[*]",
      "end_of_line = crlf",
      "insert_final_newline = true",
      "trim_trailing_whitespace = true",
      "[*.raw]",
      "insert_final_newline = false",
      "",
    ].join("\n"),
    "utf8",
  );
  const rs = await normalizeWorkspaceWriteContent(dir, "src/lib.rs", "pub fn x() {}   \n// end  ");
  assert.equal(rs, "pub fn x() {}\r\n// end\r\n");

  const raw = await normalizeWorkspaceWriteContent(dir, "fixture.raw", "no-eol  ");
  assert.equal(raw, "no-eol");
});

await test("nested .editorconfig overrides parent and stops at root = true", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-write-nested-"));
  const sub = join(dir, "sub");
  await mkdir(sub, { recursive: true });
  await writeFile(join(dir, ".editorconfig"), "[*]\nend_of_line = crlf\n", "utf8");
  await writeFile(
    join(sub, ".editorconfig"),
    "root = true\n[*]\nend_of_line = lf\ninsert_final_newline = true\n",
    "utf8",
  );
  const result = await normalizeWorkspaceWriteContent(dir, "sub/file.txt", "a\r\nb");
  assert.equal(result, "a\nb\n");
});

await test("bare workspace without config leaves plain text fixtures, empty files, binaries, and outside paths untouched", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-write-plain-"));
  assert.equal(await normalizeWorkspaceWriteContent(dir, "nested/output.txt", "ok"), "ok");
  assert.equal(await normalizeWorkspaceWriteContent(dir, "empty.rs", ""), "");
  assert.equal(await normalizeWorkspaceWriteContent(dir, "bin.dat", "abc\0def"), "abc\0def");
  await writeFile(join(dir, ".editorconfig"), "[*]\ninsert_final_newline = true\n", "utf8");
  assert.equal(
    await normalizeWorkspaceWriteContent(dir, "../outside.txt", "untouched"),
    "untouched",
  );
  assert.equal(applyTextFileStandards("", { insertFinalNewline: true }), "");
});
