export interface DirectionDraft {
  readonly text: string;
  readonly objectives?: readonly string[];
  readonly focus?: number;
  readonly completed?: readonly string[];
}

function objective(value: unknown) {
  if (typeof value !== "string" || !value.trim())
    throw new Error("Expected a non-empty objective.");
  return value.trim();
}

export function readDirection(input: {
  text: string;
  objectives?: unknown;
  focus?: unknown;
  completed?: unknown;
}): DirectionDraft {
  const { text, objectives, focus } = input;
  if (objectives !== undefined && !Array.isArray(objectives))
    throw new Error("Invalid project objectives.");
  if (input.completed !== undefined && !Array.isArray(input.completed))
    throw new Error("Invalid completed objectives.");
  const completed = input.completed?.map(objective) ?? [];
  const items = objectives?.map(objective) ?? [];
  if (
    focus !== undefined &&
    (typeof focus !== "number" || !Number.isInteger(focus) || !items[focus])
  )
    throw new Error("Invalid project focus.");
  return {
    text,
    ...(completed.length ? { completed } : {}),
    ...(items.length ? { objectives: items } : {}),
    ...(focus !== undefined ? { focus } : {}),
  };
}

export function sameDirection(a: DirectionDraft, b: DirectionDraft) {
  const left = a.objectives ?? [];
  const right = b.objectives ?? [];
  return (
    a.text === b.text &&
    a.focus === b.focus &&
    (a.completed?.length ?? 0) === (b.completed?.length ?? 0) &&
    (a.completed ?? []).every((text, i) => text === b.completed?.[i]) &&
    left.length === right.length &&
    left.every((item, i) => item === right[i])
  );
}

export function directionContext({ text, objectives, focus }: DirectionDraft) {
  if (!objectives?.length) return text;
  const work =
    focus === undefined
      ? "Choose one objective:\n" + objectives.map((item) => "- " + item).join("\n")
      : "Current focus: " + objectives[focus];
  return [text, work].filter(Boolean).join("\n\n");
}

export function refinementInput(draft: DirectionDraft, thoughts: string) {
  if (!draft.objectives?.length && !thoughts.trim()) return draft.text;
  return JSON.stringify({
    direction: draft.text,
    existing: (draft.objectives ?? []).map((text, id) => ({ id, text })),
    thoughts: thoughts.trim(),
  });
}

export function isRefinementUpdate(text: string) {
  if (!text.trimStart().startsWith("{")) return false;
  try {
    const input: unknown = JSON.parse(text);
    return (
      !!input &&
      typeof input === "object" &&
      "existing" in input &&
      Array.isArray(input.existing) &&
      "thoughts" in input &&
      typeof input.thoughts === "string"
    );
  } catch {
    return false;
  }
}

// The model may update individual objectives, but only the user can remove or focus one.
export function mergeRefinement(
  draft: DirectionDraft,
  reply: string,
): DirectionDraft & { suggestedRemovals?: number[] } {
  const raw = reply.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
  if (
    !draft.objectives?.length &&
    !raw.startsWith("{") &&
    !raw.startsWith("[") &&
    !raw.startsWith("```")
  )
    return readDirection({ ...draft, text: objective(raw) });
  const error = new Error("Pi couldn’t organize these ideas. Your draft is unchanged.");
  let result: unknown;
  try {
    result = JSON.parse(raw);
  } catch {
    throw error;
  }
  if (
    !result ||
    typeof result !== "object" ||
    !("direction" in result) ||
    typeof result.direction !== "string" ||
    (!("objectives" in result) && !("remove" in result))
  )
    throw error;
  const objectives = "objectives" in result ? result.objectives : [];
  if (!Array.isArray(objectives)) throw error;
  const items = [...(draft.objectives ?? [])];
  const changed = new Set<number>();
  for (const item of objectives as unknown[]) {
    if (!item || typeof item !== "object" || !("text" in item)) throw error;
    const text = objective(item.text);
    if (draft.objectives?.length && "id" in item && item.id !== null) {
      const id = item.id;
      // Some models number new entries consecutively even when asked to omit ids.
      // Only the exact next index is unambiguously an append.
      if (id === items.length && !items.includes(text)) {
        items.push(text);
        continue;
      }
      if (
        typeof id !== "number" ||
        !Number.isInteger(id) ||
        !draft.objectives?.[id] ||
        changed.has(id)
      )
        throw error;
      changed.add(id);
      items[id] = text;
    } else if (!items.includes(text)) items.push(text);
  }
  const removals: number[] = [];
  if ("remove" in result) {
    if (!Array.isArray(result.remove)) throw error;
    for (const id of result.remove as unknown[]) {
      if (
        typeof id !== "number" ||
        !Number.isInteger(id) ||
        !draft.objectives?.[id] ||
        removals.includes(id)
      )
        throw error;
      items[id] = draft.objectives[id];
      removals.push(id);
    }
  }
  if (!objectives.length && !removals.length) throw error;
  return {
    ...(removals.length ? { suggestedRemovals: removals } : {}),
    ...readDirection({
      completed: draft.completed,
      text: result.direction.trim() || draft.text,
      objectives: items,
      focus: draft.focus,
    }),
  };
}

export const focusCheck =
  'For this focused check, use read to inspect the relevant files. Only if every part of the current focus is already demonstrated, reply with one line beginning "Appears satisfied: " citing the file path and specific evidence. No task in that case. Missing checks, partial results or subjective judgments need further review instead.';
