export interface DirectionDraft {
  readonly text: string;
  readonly objectives?: readonly string[];
  readonly focus?: number;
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
}): DirectionDraft {
  const { text, objectives, focus } = input;
  if (objectives !== undefined && !Array.isArray(objectives))
    throw new Error("Invalid project objectives.");
  const items = objectives?.map(objective) ?? [];
  if (
    focus !== undefined &&
    (typeof focus !== "number" || !Number.isInteger(focus) || !items[focus])
  )
    throw new Error("Invalid project focus.");
  return {
    text,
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
  if (!draft.objectives?.length) return [draft.text, thoughts.trim()].filter(Boolean).join("\n\n");
  return JSON.stringify({
    direction: draft.text,
    existing: draft.objectives.map((text, id) => ({ id, text })),
    thoughts: thoughts.trim(),
  });
}

// The model may update individual objectives, but only the user can remove or focus one.
export function mergeRefinement(draft: DirectionDraft, reply: string): DirectionDraft {
  const raw = reply.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
  if (
    !draft.objectives?.length &&
    !raw.startsWith("{") &&
    !raw.startsWith("[") &&
    !raw.startsWith("```")
  )
    return { text: objective(raw) };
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
    !("objectives" in result) ||
    !Array.isArray(result.objectives) ||
    !result.objectives.length
  )
    throw error;
  const items = [...(draft.objectives ?? [])];
  const changed = new Set<number>();
  for (const item of result.objectives as unknown[]) {
    if (!item || typeof item !== "object" || !("text" in item)) throw error;
    const text = objective(item.text);
    if ("id" in item && item.id !== null) {
      const id = item.id;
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
  return readDirection({
    text: result.direction.trim() || draft.text,
    objectives: items,
    focus: draft.focus,
  });
}
