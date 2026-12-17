import type { SessionTranscriptRole } from "@pi-gui/session-driver";
import { CREATED_TASK_TAG } from "./code-suggestion";

const proposal =
  'Before writing a "Task:" line, check whether your proposed change would silently choose a major product or architectural commitment not settled by the direction or existing code (such as core data representation, algorithm/architecture family, language/runtime/framework, user-facing interface or protocol, a competing performance/complexity trade-off, a pivot collision with existing code, or what direction to take once the current one is met). If so, DO NOT write a "Task:" line or hide the choice behind an example like "e.g., ..."; write at most one short context sentence (never repeating the Evidence below) and finish with 1 to 3 concise decision blocks instead:\nDecision: <focused question>\nEvidence: <one short sentence citing what you observed in the repo or direction>\n- <2–5 word option label> (Recommended) — <one crisp sentence under ~20 words stating real failure mode and reversibility verdict>\n- <2–5 word option label> — <one crisp sentence under ~20 words stating real failure mode and reversibility verdict>\nRule: <one-line rule of thumb mapping priority to option, e.g. daily driver → A; quick prototype → B>\nKeep option labels short and scannable with no parenthetical explanations. State concrete real-world consequences and reversibility (additive vs. lock-in, naming familiar examples when helpful) instead of generic textbook slogans. Always mark one option "(Recommended)" based on what holds up long-term for the standing direction—never out of sunk-cost bias, temporary scaffolding, or short-term prototype convenience. When the direction is broad or open-ended, partition the full possibility space along the highest-leverage first-principles axis (goal, abstraction level, paradigm, or core constraint) instead of only listing the top 3 popular tools/frameworks—so unconventional, low-level, or custom paths remain reachable in 1–2 follow-up splits. Prefer 1 root Decision; only bundle 2–3 when truly independent forks all block the very next step. Never ask about naming, code style, folder layout, or small refactors easily changed later. When no major fork is open, explain what you observed in one or two sentences and finish with a separate plain line starting with "Task: " followed by one clear, complete, unambiguous instruction including how to check it. Use the user’s language after the label. Never include both "Decision:" and "Task:" in the same reply. Omit both if you have no recommendation.';
const discoveryScope = `Use existing code as context and follow the current direction even if it changes course. Check relevant source with a few focused lookups relative to the project root. Skip build output and .git. ${proposal}`;

export const DEFAULT_SUGGESTION_PROMPTS = {
  "refine-direction":
    "Clarify this project direction in no more than a few sentences. Preserve its intent.",
  "next-step": `Identify the intended workflow from the direction and available docs and source. Check what already works. If a major product or architectural choice is still open—or the current direction is already met—surface 1 to 3 concise Decision blocks backed by repo evidence instead of guessing. Otherwise propose one clear, observable, complete missing step in that workflow. Avoid inventing a different interface. ${discoveryScope}`,
  maintain: `Check the existing files for a concrete problem—bugs, broken checks, dead or obsolete code left over from a pivot, performance bottlenecks, or structural friction—rather than unbuilt features (missing capabilities belong to Build). If the existing code is healthy and you cannot verify a concrete defect, dead code, or friction worth fixing, say so and stop without proposing a task or decision. Otherwise explain what is wrong and either surface 1 to 3 concise Decision blocks backed by repo evidence when fixing it involves a real technical trade-off or pivot collision, or suggest one concrete fix when the path is clear. ${discoveryScope}`,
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
export type SuggestionPromptSettings = SuggestionPrompts & { readonly keepPriorContext: boolean };
export const DEFAULT_SUGGESTION_PROMPT_SETTINGS: SuggestionPromptSettings = {
  ...DEFAULT_SUGGESTION_PROMPTS,
  keepPriorContext: false,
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
      (key) => key !== "keepPriorContext" && !Object.hasOwn(DEFAULT_SUGGESTION_PROMPTS, key),
    )
  ) {
    throw new Error("Unrecognized prompt settings.");
  }
  if (Object.hasOwn(record, "keepPriorContext") && typeof record.keepPriorContext !== "boolean") {
    throw new Error("Keep prior context must be on or off.");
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
