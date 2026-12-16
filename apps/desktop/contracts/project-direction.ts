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

export function appendDirectionDecisions(
  draft: DirectionDraft,
  selections: readonly { readonly question: string; readonly choice: string }[],
): DirectionDraft {
  const existing = new Set(
    draft.text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
  );
  const additions: string[] = [];
  for (const { question, choice } of selections) {
    const line = `- ${question.replace(/[?？]+$/, "").trim()}: ${choice.trim()}`;
    if (line.length > 3 && !existing.has(line)) {
      existing.add(line);
      additions.push(line);
    }
  }
  if (!additions.length) return draft;
  const base = draft.text.trimEnd();
  return readDirection({
    ...draft,
    text: base ? `${base}\n${additions.join("\n")}` : additions.join("\n"),
  });
}

// Only the new text is sent for refinement. The response has no authority
// over the existing list, even if the model invents ids or removal instructions.
export function mergeRefinement(
  draft: DirectionDraft,
  reply: string,
  adding = false,
): DirectionDraft {
  const raw = reply.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1");
  let direction: string;
  let ideas: string[] = [];
  if (/^[{[`]/.test(raw)) {
    try {
      const result: unknown = JSON.parse(raw);
      if (
        !result ||
        typeof result !== "object" ||
        !("direction" in result) ||
        typeof result.direction !== "string" ||
        !("objectives" in result) ||
        !Array.isArray(result.objectives) ||
        !result.objectives.length
      )
        throw new Error();
      direction = result.direction.trim();
      ideas = result.objectives.map((item: unknown) =>
        objective(item && typeof item === "object" && "text" in item ? item.text : undefined),
      );
    } catch {
      throw new Error("Pi couldn’t organize these ideas. Your draft is unchanged.");
    }
  } else {
    direction = objective(raw);
    if (adding) ideas.push(direction);
  }
  const items = [...(draft.objectives ?? [])];
  for (const idea of ideas) if (!items.includes(idea)) items.push(idea);
  return readDirection({
    ...draft,
    text: adding ? draft.text : direction || draft.text,
    objectives: items,
  });
}
