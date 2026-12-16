import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const specDir = path.join(root, ".agents", "skills", "verify-pi-gui", "scripts");

// Playwright transpiles these proof specs without typechecking them, and the
// desktop typecheck projects only include src/, electron/ and contracts/, so no
// existing lane covers them. Bundler resolution mirrors how Playwright runs
// them: the specs import extensionless relative .ts modules that NodeNext
// rejects, and they reach the shared desktop helper across directories.
const compilerOptions = [
  "--noEmit",
  "--pretty",
  "false",
  "--strict",
  "--target",
  "ES2022",
  "--lib",
  "ES2022,DOM",
  "--module",
  "esnext",
  "--moduleResolution",
  "bundler",
  "--esModuleInterop",
  "--resolveJsonModule",
  "--skipLibCheck",
  "--forceConsistentCasingInFileNames",
  "--types",
  "node",
];

function typecheck(files) {
  const result = spawnSync(
    process.execPath,
    [require.resolve("typescript/bin/tsc"), ...compilerOptions, ...files],
    { cwd: root, encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
  );
  assert.ifError(result.error);
  // tsc also reports diagnostics in imported app code, which owns them through
  // apps/desktop, so the exit status alone is not this guard's signal. Only
  // diagnostics inside the checked files fail the run.
  const owned = new Set(files.map((file) => path.resolve(root, file)));
  const diagnostics = [];
  for (const line of `${result.stdout}${result.stderr}`.split("\n")) {
    const match = /^(.*)\(\d+,\d+\): error TS\d+:/.exec(line);
    if (match && owned.has(path.resolve(root, match[1]))) diagnostics.push(line.trim());
  }
  return diagnostics;
}

async function proofSpecs() {
  const entries = await readdir(specDir);
  const specs = entries
    .filter((name) => name.endsWith(".spec.ts"))
    .sort()
    .map((name) => path.join(specDir, name));
  // A missing or renamed spec must not silently turn this guard into a no-op.
  assert.ok(specs.length > 0, `No proof specs found in ${path.relative(root, specDir)}`);
  return specs;
}

test("verify-pi-gui proof specs typecheck against the shared desktop helpers", async () => {
  const specs = await proofSpecs();
  const diagnostics = typecheck(specs);
  assert.deepEqual(
    diagnostics,
    [],
    `tsc --noEmit failed for ${specs.map((spec) => path.relative(root, spec)).join(", ")}` +
      `\n${diagnostics.join("\n")}`,
  );
});

test("the guard fails when a proof spec import cannot resolve", async () => {
  const fixture = path.join(
    await mkdtemp(path.join(tmpdir(), "pi-gui-skill-spec-types-")),
    "broken.spec.ts",
  );
  await writeFile(
    fixture,
    'import { launchDesktop } from "./missing-desktop-helper";\n' +
      "export const driven = launchDesktop;\n",
  );
  const diagnostics = typecheck([fixture]);
  assert.equal(diagnostics.length, 1, `Expected one unresolved-import diagnostic:\n${diagnostics}`);
  assert.match(diagnostics[0], /TS2307/);
  // tsc prints diagnostics relative to its cwd, so resolve before comparing.
  assert.equal(path.resolve(root, diagnostics[0].split("(")[0]), fixture, diagnostics[0]);
});
