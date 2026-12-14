import {
  mergeRefinement,
  directionContext,
  readDirection,
} from "../../contracts/project-direction";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import {
  readSuggestionProjectGoal,
  saveSuggestionProjectGoal,
} from "../../electron/platform/files/suggestion-project-goal";

test("directions live in the profile and reject stale writes", async () => {
  const project = await mkdtemp(join(tmpdir(), "pi-direction-project-"));
  const profile = await mkdtemp(join(tmpdir(), "pi-direction-profile-"));
  const agents = join(project, "AGENTS.md");
  const original = "## Product direction\n\nOld direction.\n";
  await writeFile(agents, original);
  const initial = await readSuggestionProjectGoal(profile, project);
  expect(initial.text).toBe("");
  const saved = await saveSuggestionProjectGoal(profile, project, {
    text: "New direction",
    revision: initial.revision,
  });
  expect((await readSuggestionProjectGoal(profile, project)).text).toBe("New direction");
  await expect(
    saveSuggestionProjectGoal(profile, project, { text: "Stale", revision: initial.revision }),
  ).rejects.toThrow("Project direction changed");
  expect((await readSuggestionProjectGoal(profile, project)).revision).toBe(saved.revision);
  expect(await readFile(agents, "utf8")).toBe(original);
});

test("refinement preserves focus and unrelated objectives and rejects an invalid rewrite", () => {
  const draft = { text: "Fast notes", objectives: ["Stay offline", "Keep shortcuts"], focus: 1 };
  const change = { id: 0, text: "Save locally" };
  const reply = (...objectives: unknown[]) => JSON.stringify({ direction: draft.text, objectives });
  expect(mergeRefinement(draft, reply(change, { text: "Export PDF" }))).toEqual({
    ...draft,
    objectives: ["Save locally", "Keep shortcuts", "Export PDF"],
  });
  for (const invalid of [
    "plain text",
    '{"direction":"truncated',
    reply(),
    reply(change, change),
    reply({ ...change, id: 4 }),
    reply({ text: " " }),
  ]) {
    expect(() => mergeRefinement(draft, invalid)).toThrow();
  }
  expect(directionContext(draft)).toBe("Fast notes\n\nCurrent focus: Keep shortcuts");
  expect(() => readDirection({ ...draft, focus: -1 })).toThrow();
  expect(() => readDirection({ ...draft, objectives: [1] })).toThrow();
});

test("changing only the focus invalidates an old editor revision", async () => {
  const project = await mkdtemp(join(tmpdir(), "focus-project-"));
  const profile = await mkdtemp(join(tmpdir(), "focus-profile-"));
  const initial = await readSuggestionProjectGoal(profile, project);
  const saved = await saveSuggestionProjectGoal(profile, project, {
    ...initial,
    text: "Write offline",
    objectives: ["Export", "Import"],
  });
  const focused = await saveSuggestionProjectGoal(profile, project, { ...saved, focus: 0 });
  await expect(saveSuggestionProjectGoal(profile, project, { ...saved, focus: 1 })).rejects.toThrow(
    "Project direction changed",
  );
  expect(await readSuggestionProjectGoal(profile, project)).toEqual(focused);
});
