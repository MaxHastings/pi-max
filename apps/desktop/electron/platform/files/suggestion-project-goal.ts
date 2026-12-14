import {
  readDirection,
  sameDirection,
  type DirectionDraft,
} from "../../../contracts/project-direction";
import { createHash } from "node:crypto";
import { mkdir, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { isMissingFileError } from "@pi-gui/catalogs/node";
import { writeFileAtomic } from "@pi-gui/catalogs/node/atomic-write";
import type { SuggestionProjectGoal } from "../../../contracts/code-suggestion";

const pendingSaves = new Set<string>();

async function goalPath(dataDir: string, workspacePath: string): Promise<string> {
  const project = await realpath(workspacePath);
  const key = createHash("sha256").update(project).digest("hex");
  return join(dataDir, "project-directions", `${key}.json`);
}

async function readGoal(filePath: string): Promise<SuggestionProjectGoal> {
  let content: string;
  try {
    content = await readFile(filePath, "utf8");
  } catch (error) {
    if (isMissingFileError(error)) content = "";
    else throw error;
  }
  let draft: DirectionDraft = { text: "" };
  if (content) {
    const parsed: unknown = JSON.parse(content);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("text" in parsed) ||
      typeof parsed.text !== "string"
    )
      throw new Error("Saved project direction is invalid.");
    draft = readDirection({ ...parsed, text: parsed.text });
  }
  return { ...draft, revision: createHash("sha256").update(content).digest("hex") };
}

export async function readSuggestionProjectGoal(dataDir: string, workspacePath: string) {
  return readGoal(await goalPath(dataDir, workspacePath));
}

export async function saveSuggestionProjectGoal(
  dataDir: string,
  workspacePath: string,
  input: SuggestionProjectGoal,
): Promise<SuggestionProjectGoal> {
  const { revision } = input;
  const goal = readDirection({ ...input, text: input.text.trim() });
  const filePath = await goalPath(dataDir, workspacePath);
  if (pendingSaves.has(filePath)) throw new Error("A project direction save is in progress.");
  pendingSaves.add(filePath);
  try {
    const current = await readGoal(filePath);
    if (revision !== current.revision) {
      throw new Error(
        "Project direction changed. Close and reopen the editor to load the latest direction.",
      );
    }
    if (sameDirection(goal, current)) return current;
    await mkdir(join(dataDir, "project-directions"), { recursive: true });
    await writeFileAtomic(filePath, JSON.stringify(goal), {
      beforeReplace: async () => {
        if ((await readGoal(filePath)).revision !== revision) {
          throw new Error(
            "Project direction changed. Close and reopen the editor to load the latest direction.",
          );
        }
      },
    });
    return readGoal(filePath);
  } finally {
    pendingSaves.delete(filePath);
  }
}
