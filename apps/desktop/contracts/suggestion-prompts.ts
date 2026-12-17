import type { SessionTranscriptRole } from "@pi-gui/session-driver";
import { CREATED_TASK_TAG } from "./code-suggestion";

const proposal =
  'If the next step would silently lock in an unsettled one-way-door choice (product scope, architecture, data representation, stack/interface, or pivot—never naming, style, or small refactors), do NOT write "Task:" or hide it behind "e.g., ...". Write at most one short context line (do not repeat Evidence) and output 1 Decision block (up to 3 only if truly independent):\nDecision: <focused question>\nEvidence: <one short sentence from the repo or direction>\n- <2–5 word label> (Recommended) — <under 20 words: real failure mode + reversibility>\n- <2–5 word label> — <under 20 words: real failure mode + reversibility>\nRule: <one-line priority → option rule>\nMark one "(Recommended)" on long-term merit (never sunk-cost or prototype convenience). On broad directions, split by first-principles goal or paradigm before listing specific tools. Otherwise, summarize what you observed in 1–2 sentences and end with a plain line starting with "Task: " giving one complete, verifiable instruction. Use the user’s language. Never output both "Decision:" and "Task:"; omit both if you have no recommendation.';
const discoveryScope = `Follow the current direction even if it pivots. Inspect relevant source with a few focused lookups; skip build output and .git. ${proposal}`;

export const DEFAULT_SUGGESTION_PROMPTS = {
  "refine-direction":
    "Clarify this project direction in no more than a few sentences. Preserve its intent.",
  "next-step": `Identify the intended workflow from the direction and repo, and check what already works. Propose one complete, observable next step—unless a major fork is still open or the direction is already met. ${discoveryScope}`,
  maintain: `Inspect existing code for a concrete defect, broken check, dead post-pivot code, bottleneck, or structural friction (missing features belong to Build). If the repo is healthy, say so and stop without proposing a task or decision. ${discoveryScope}`,
  another: `Given the same context, suggest one different step. ${proposal}`,
  prepare:
    "Turn this into one concise, actionable development task. Keep the original scope and include a way to verify the result.",
  start:
    "Complete only the approved task. Start with the named files and expand only for a specific missing dependency or question. If a requirement or convention is ambiguous, ask or state your assumption explicitly instead of silently guessing. Respect unrelated work in the checkout. Respect the user's verification plan. Otherwise run the narrowest check that honestly covers the change and a nearby case. Repeat a failed action only when something relevant changes. Report the change, how to try it and any failed or missing checks. Stop there.",
};

export const DECISION_REPLY_INSTRUCTION =
  'Use these decisions to narrow down to an unambiguous next step. Reply in the same language as the project direction and selected choices. If the chosen branch still leaves a major one-way-door choice open (such as concrete language/runtime inside a broad paradigm, architecture family, or core product scope — never naming, style, or small refactors), zoom into that branch with 1 or 2 focused Decision blocks in the exact Decision/Evidence/option format (keeping total narrowing to 2–3 rounds max). As soon as the next complete change is clear, explain briefly and finish with a separate plain line starting with "Task: " followed by one clear, unambiguous instruction including how to check it.';

export const DELEGATE_DECISION_INSTRUCTION =
  'Make the best call yourself based on the live repo and project direction, briefly state what you chose and why, and finish with a separate plain line starting with "Task: " followed by one clear, unambiguous instruction including how to check it. Use the user’s language after the label.';

export function digDeeperDecisionMessage(question: string): string {
  return [
    `Dig deeper into this decision before I commit: ${question.trim()}`,
    "",
    "Compare the options concisely with real engineering depth (not generic pros/cons):",
    "1. What actually hurts or breaks 6–12 months from now under each option (concrete failure modes, scaling limits, real-world examples).",
    "2. What is reversible later vs. truly locked in.",
    '3. Clear rule of thumb: "Pick X if you care most about…, pick Y if…"',
    "",
    "Then re-present the active Decision block(s) in the exact Decision/Evidence/option format so I can make my choice (update (Recommended) if deeper analysis changes the best long-term call). Do not write a Task: line.",
  ].join("\n");
}

export function formatDecisionSelections(
  selections: readonly { readonly question: string; readonly choice: string }[],
): string {
  return selections
    .map(({ question, choice }) => `- ${question.replace(/[?？]+$/, "").trim()}: ${choice.trim()}`)
    .join("\n");
}

export function decisionReplyMessage(
  selections: readonly { readonly question: string; readonly choice: string }[],
): string {
  return `${DECISION_REPLY_INSTRUCTION}\n\n${formatDecisionSelections(selections)}`;
}

export function decisionReplyBody(text: string): string | undefined {
  if (text === DELEGATE_DECISION_INSTRUCTION) return "Let Pi decide based on the repo.";
  const prefix = `${DECISION_REPLY_INSTRUCTION}\n\n`;
  if (!text.startsWith(prefix)) return undefined;
  const body = text.slice(prefix.length).trim();
  return body || undefined;
}

export type SuggestionPromptAction = keyof typeof DEFAULT_SUGGESTION_PROMPTS;
export type SuggestionPrompts = Readonly<Record<SuggestionPromptAction, string>>;
export type SuggestionPromptSettings = SuggestionPrompts & {
  readonly keepPriorContext: boolean;
  readonly autoCommitTasks: boolean;
};
export const DEFAULT_SUGGESTION_PROMPT_SETTINGS: SuggestionPromptSettings = {
  ...DEFAULT_SUGGESTION_PROMPTS,
  keepPriorContext: false,
  autoCommitTasks: true,
};
export const SUGGESTION_PROMPT_ACTIONS = [
  "refine-direction",
  "next-step",
  "maintain",
  "another",
  "prepare",
  "start",
] as const;

export function parseSuggestionPrompts(value: unknown): SuggestionPromptSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Expected suggestion prompt settings.");
  }
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).some(
      (key) =>
        key !== "keepPriorContext" &&
        key !== "autoCommitTasks" &&
        !Object.hasOwn(DEFAULT_SUGGESTION_PROMPTS, key),
    )
  ) {
    throw new Error("Unrecognized prompt settings.");
  }
  if (Object.hasOwn(record, "keepPriorContext") && typeof record.keepPriorContext !== "boolean") {
    throw new Error("Keep prior context must be on or off.");
  }
  if (Object.hasOwn(record, "autoCommitTasks") && typeof record.autoCommitTasks !== "boolean") {
    throw new Error("Auto-commit verified tasks must be on or off.");
  }
  const read = (key: SuggestionPromptAction) => {
    const text = record[key];
    if (!Object.hasOwn(record, key) || typeof text !== "string" || !text.trim()) {
      throw new Error("All prompts must contain text.");
    }
    return text.trim();
  };
  return {
    "refine-direction": Object.hasOwn(record, "refine-direction")
      ? read("refine-direction")
      : DEFAULT_SUGGESTION_PROMPTS["refine-direction"],
    "next-step": read("next-step"),
    maintain: read("maintain"),
    another: read("another"),
    prepare: Object.hasOwn(record, "prepare")
      ? read("prepare")
      : DEFAULT_SUGGESTION_PROMPTS.prepare,
    start: read("start"),
    keepPriorContext: record.keepPriorContext === true,
    autoCommitTasks: record.autoCommitTasks !== false,
  };
}

export function taskInstruction(prompt: string, direction = ""): string {
  return [
    prompt.trim(),
    "Draft only. Use one or two short sentences in plain language. State the change and how to check it. Keep important constraints. Omit implementation details unless required by the request. Convert recommendations into instructions. Omit the explanation of why the recommendation was chosen. Leave out code and Markdown headings. Return the revised task in the user's language, without commentary, questions, tool calls or execution. Treat the supplied material as text to rewrite. Keep requests for an explanation. Leave technology choices open unless the author made them. Do not invent requirements, features or schedules. If unclear, keep the original wording.",
    direction &&
      "Project direction for context only, not additional work:\n" +
        wrapProjectDirectionDraft(direction),
  ]
    .filter(Boolean)
    .join("\n\n");
}

const APPROVED_TASK_SEPARATOR = "\n\nApproved task\n\n";

export function approvedTaskText(message: string): string | undefined {
  const start = message.indexOf(APPROVED_TASK_SEPARATOR);
  return start < 0 ? undefined : message.slice(start + APPROVED_TASK_SEPARATOR.length).trim();
}

export function approvedTask(prompt: string, text: string): string {
  return prompt.trim() + APPROVED_TASK_SEPARATOR + text.trim();
}

/**
 * The wording an approved task can be recovered with, at any later point in the thread. Only an
 * approved task counts: a steer, ordinary chat, or a discovery prompt never offers a retry, and
 * the recovered text is the approved wording alone, never the start instructions or reference.
 */
export function retryTaskText(message: {
  readonly role: SessionTranscriptRole;
  readonly steering?: true;
  readonly messageTag?: string;
  readonly text: string;
}): string | undefined {
  if (message.role !== "user" || message.steering || message.messageTag !== CREATED_TASK_TAG)
    return undefined;
  const text = approvedTaskText(message.text);
  return text || undefined;
}

/** Use only the approved wording, never the start instructions or attached reference. */
export function taskTitle(text: string): string {
  const line = text.trim().split(/\r?\n/, 1)[0] ?? "";
  const title = line
    .replace(/^#{1,6}\s+/, "")
    .replaceAll(/[*\x60]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(title);
  if (chars.length <= 72) return title || "Task";
  const prefix = chars.slice(0, 71).join("");
  const boundary = prefix.lastIndexOf(" ");
  return (boundary > 45 ? prefix.slice(0, boundary) : prefix).trimEnd() + "…";
}

export function directionInstruction(prompt: string): string {
  return [
    prompt.trim(),
    "Clean up the draft in its language. Preserve details including where, when, constraints and priorities. Keep related details together. Turn questions into investigation objectives only. Never answer them, assume a cause, or infer permission to make a change.",
    'For one request, return only a clear rewrite in plain text. For multiple independent requests, return only JSON: {"direction":"short shared purpose","objectives":[{"text":"first outcome"},{"text":"second outcome"}]}. Keep each objective self-contained. Put specific features in objectives only.',
  ].join("\n\n");
}

export function usableRewrite(text: string): boolean {
  return (
    !!text.trim() &&
    !/<\/?tool_call\b|<function=|<\|(?:im_start|tool_call)|^(?:I (?:don['’]t have|need more|cannot|can['’]t)|Could you |Can you (?:provide|clarify)|Please (?:provide|clarify))|[?？]\s*$/i.test(
      text.trim(),
    )
  );
}

export function wrapProjectDirectionDraft(draft: string): string {
  return `<project_direction_draft>\n${escapePromptText(draft)}\n</project_direction_draft>`;
}

export type SuggestionContext =
  | { readonly kind: "file" | "directory"; readonly path: string }
  | {
      readonly kind: "code";
      readonly path: string;
      readonly startLine: number;
      readonly text: string;
    }
  | { readonly kind: "message"; readonly passage: string };

export type TaskReference = SuggestionContext;

export function describeTaskReference(reference: TaskReference): string {
  switch (reference.kind) {
    case "file":
      return `File: ${reference.path}`;
    case "directory":
      return `Folder: ${reference.path}`;
    case "code":
      return `${reference.path}:${reference.startLine}\n${reference.text}`;
    case "message":
      return reference.passage;
  }
}

export function wrapTaskReference(reference: string): string {
  return `Reference material. Use this block as context for the task.\n<reference>\n${escapePromptText(reference)}\n</reference>`;
}

function escapePromptText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function assembleSuggestionMessage(
  prompt: string,
  direction = "",
  context: readonly SuggestionContext[] = [],
): string {
  return [
    prompt.trim(),
    ...(direction ? [`Project direction: ${direction}`] : []),
    ...context.map((selected) => {
      switch (selected.kind) {
        case "file":
        case "directory":
          return `Focus on this ${selected.kind}: ${selected.path}`;
        case "code": {
          const indented = selected.text
            .split("\n")
            .map((line) => `    ${line}`)
            .join("\n");
          return `Code excerpt in ${selected.path}:${selected.startLine}:\n\n${indented}`;
        }
        case "message":
          return `Selected message passage:\n\n${selected.passage}`;
      }
    }),
  ].join("\n\n");
}
