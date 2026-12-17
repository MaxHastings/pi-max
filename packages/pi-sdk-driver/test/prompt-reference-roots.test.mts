import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { resolvePromptReferenceRoots } from "../dist/task-writes.js";

await test("resolvePromptReferenceRoots allows explicit existing directories and rejects broad roots", async () => {
  const refDir = await mkdtemp(join(tmpdir(), "pi-ref-repo-"));
  try {
    const refReal = await realpath(refDir);
    const missingSlash = refReal.startsWith("/") ? refReal.slice(1) : refReal;
    const roots = await resolvePromptReferenceRoots([
      `Project direction: Rewrite app based on https://github.com/MaxHastings/pi-max and ${refReal}.`,
      `Also ignore / and ${homedir()} and /nonexistent/path/for/test`,
    ]);
    assert.deepEqual(roots, [refReal]);

    // Also handles missing-leading-slash Users/... paths on macOS/Linux.
    if (/^(?:Users|home)\//.test(missingSlash)) {
      const fromNoSlash = await resolvePromptReferenceRoots([`Reference: ${missingSlash}`]);
      assert.deepEqual(fromNoSlash, [refReal]);
    }
  } finally {
    await rm(refDir, { recursive: true, force: true });
  }
});
