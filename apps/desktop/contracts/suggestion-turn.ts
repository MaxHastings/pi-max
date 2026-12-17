import type { SessionSnapshot, SessionTranscriptMessage } from "@pi-gui/session-driver";
import { CREATED_TASK_TAG, MAX_TASK_DRAFT_LENGTH } from "./code-suggestion";
import type {
  DiscoveryIntent,
  ProjectSuggestionSource,
  ProjectTaskSource,
} from "./code-suggestion";
import { decisionReplyBody, type SuggestionPromptAction } from "./suggestion-prompts";

export interface DecisionSelection {
  readonly question: string;
  readonly choice: string;
}

export interface DecisionOption {
  readonly label: string;
  readonly tradeoff?: string;
  readonly recommended?: true;
}

export interface DecisionFork {
  readonly question: string;
  readonly evidence?: string;
  readonly rule?: string;
  readonly options: readonly DecisionOption[];
}

export interface SuggestedDecision {
  readonly messageId: string;
  readonly sourceMessageId?: string;
  readonly audit: string;
  readonly forks: readonly DecisionFork[];
}

export type SuggestionAction =
  | {
      readonly action: "discover";
      readonly source: ProjectSuggestionSource & { readonly intent: DiscoveryIntent };
    }
  | {
      readonly action: "create-task";
      readonly text: string;
      readonly source: ProjectTaskSource;
      /**
       * Project-relative files the task may read and edit in place. Absent keeps the task
       * ordinary across the whole workspace.
       */
      readonly files?: readonly string[];
    }
  | { readonly action: "another"; readonly messageId: string }
  | {
      readonly action: "decide";
      readonly messageId: string;
      readonly selections: readonly DecisionSelection[];
      readonly saveToDirection?: boolean;
    }
  | { readonly action: "delegate-decision"; readonly messageId: string }
  | { readonly action: "dig-deeper"; readonly messageId: string; readonly question: string }
  | { readonly action: "auto-start"; readonly maxSteps?: number }
  | { readonly action: "auto-stop" }
  | { readonly action: "auto-dismiss" };

export const DEFAULT_AUTO_MAX_STEPS = 5;
export const MAX_AUTO_STEPS = 10;
export const AUTO_MAINTAIN_INTERVAL = 3;

export const SUGGESTION_MESSAGE_TAGS = {
  "next-step": "pi-gui.suggestion.build",
  maintain: "pi-gui.suggestion.maintain",
  another: "pi-gui.suggestion.another",
  decide: "pi-gui.suggestion.decide",
  prepare: "pi-gui.suggestion.prepare",
  start: "pi-gui.suggestion.try",
} as const satisfies Record<Exclude<SuggestionPromptAction, "refine-direction"> | "decide", string>;

interface SuggestionTranscriptToolItem {
  readonly kind: "tool";
  readonly toolName: string;
  readonly status: string;
}

type SuggestionTranscriptItem =
  | SessionTranscriptMessage
  | SuggestionTranscriptToolItem
  | { readonly kind: "summary"; readonly freshContext?: true }
  | { readonly kind: "activity" | "card" | "custom" | "pin" | "contextBoundary" };

/** A manual title alone is never enough evidence that this is a discovery thread. */
export function isUntitledDiscovery(
  title: "Build" | "Maintain",
  transcript: readonly SuggestionTranscriptItem[],
) {
  const expected = SUGGESTION_MESSAGE_TAGS[title === "Build" ? "next-step" : "maintain"];
  let started = false;
  for (const item of transcript) {
    if (item.kind !== "message" || item.role !== "user") continue;
    if (!started && item.messageTag !== expected) return false;
    if (item.messageTag === CREATED_TASK_TAG || item.messageTag === SUGGESTION_MESSAGE_TAGS.start)
      return false;
    started = true;
  }
  return started;
}

function separatesSuggestionContext(item: SuggestionTranscriptItem | undefined): boolean {
  return (
    item?.kind === "contextBoundary" || (item?.kind === "summary" && item.freshContext === true)
  );
}

export function latestSuggestionTurn(
  transcript: readonly SuggestionTranscriptItem[],
  outcome?: SessionSnapshot["lastRunOutcome"],
) {
  let reply: SessionTranscriptMessage | undefined;
  let preparedTask: SessionTranscriptMessage | undefined;
  let sawPreparation = false;
  let skipPreparationBoundary = false;
  for (let index = transcript.length - 1; index >= 0; index--) {
    const item = transcript[index];
    if (separatesSuggestionContext(item)) {
      if (!skipPreparationBoundary) return;
      skipPreparationBoundary = false;
    }
    if (!item || item.kind !== "message") continue;
    if (item.role === "assistant" && item.text.trim()) reply ??= item;
    if (item.role !== "user") continue;
    const tag = item.messageTag;
    if (tag === SUGGESTION_MESSAGE_TAGS.prepare) {
      if (!sawPreparation && outcome === "completed" && reply && isCompleteReply(reply)) {
        preparedTask = reply;
      }
      // A preparation always has its own boundary. Its source suggestion is immediately
      // before it, possibly with earlier attempts still visible in between.
      sawPreparation = true;
      skipPreparationBoundary = true;
      reply = undefined;
      continue;
    }
    if (
      tag !== SUGGESTION_MESSAGE_TAGS["next-step"] &&
      tag !== SUGGESTION_MESSAGE_TAGS.maintain &&
      tag !== SUGGESTION_MESSAGE_TAGS.another &&
      tag !== SUGGESTION_MESSAGE_TAGS.decide
    ) {
      return;
    }
    return {
      prompt: item,
      tag,
      reply,
      preparedTask,
      retry:
        (!sawPreparation && outcome !== undefined && outcome !== "completed") ||
        !isCompleteReply(reply),
    };
  }
}

/** Follow consecutive alternatives and decisions back to their scoped Build or Maintain request.
 * Never borrow context across a separate conversation or a fresh start. */
export function discoveryReference(transcript: readonly SuggestionTranscriptItem[]) {
  const decisions: string[] = [];
  for (let i = transcript.length - 1; i >= 0; i--) {
    const item = transcript[i];
    if (separatesSuggestionContext(item)) return;
    if (item?.kind !== "message" || item.role !== "user") continue;
    if (item.messageTag === SUGGESTION_MESSAGE_TAGS.another) continue;
    if (item.messageTag === SUGGESTION_MESSAGE_TAGS.decide) {
      const body = decisionReplyBody(item.text);
      if (body) decisions.unshift(body);
      continue;
    }
    if (
      item.messageTag !== SUGGESTION_MESSAGE_TAGS["next-step"] &&
      item.messageTag !== SUGGESTION_MESSAGE_TAGS.maintain
    )
      return;
    const request = item.text.endsWith("\n\n" + TOOL_CALL_GUIDANCE)
      ? item.text.slice(0, -TOOL_CALL_GUIDANCE.length - 2)
      : item.text;
    const resolved = decisions.length ? `\n\nDirector decisions:\n${decisions.join("\n")}` : "";
    const text = "Original discovery request (context only)\n" + request + resolved;
    // Retain the selection and director decisions at the end of unusually long custom prompts.
    if (text.length <= MAX_TASK_DRAFT_LENGTH) return text;
    const prefix = text.slice(0, 4000) + "\n… [excerpt omitted] …\n";
    return prefix + text.slice(prefix.length - MAX_TASK_DRAFT_LENGTH);
  }
}

export function printedToolCall(text: string): boolean {
  return /^\s*(?:<tool_call\b|<function=)/i.test(text);
}

const DECISION_HEADER = /^(?:\*{0,2}|#{1,4}\s*)Decision(?:\s+\d+)?:\*{0,2}[ \t]+(.+)$/i;
const EVIDENCE_HEADER = /^\*{0,2}Evidence:\*{0,2}[ \t]+(.+)$/i;
const RULE_HEADER = /^\*{0,2}Rule(?:\s+of\s+thumb)?:\*{0,2}[ \t]+(.+)$/i;
const OPTION_BULLET = /^(?:[-*•]|\d+[.)])[ \t]+(.+)$/;
const RECOMMENDED_MARKER = /\s*(?:\(\s*recommended\s*\)|\[\s*recommended\s*\])/i;
const RECOMMENDED_MARKER_GLOBAL = /\s*(?:\(\s*recommended\s*\)|\[\s*recommended\s*\])/gi;
const RECOMMENDED_PREFIX = /^\*{0,2}recommended\*{0,2}\s*:\s*/i;

function stripOuterBold(text: string): string {
  const trimmed = text.trim();
  const match = /^\*\*(.+)\*\*$/.exec(trimmed);
  return match?.[1]?.trim() ?? trimmed;
}

function parseDecisionOption(raw: string): DecisionOption | undefined {
  if (/```|~~~|<tool_call\b|<function=/i.test(raw)) return;
  const separator = /\s+(?:—|–|--|-)\s+/.exec(raw);
  const rawLabel = separator ? raw.slice(0, separator.index) : raw;
  const rawTradeoff = separator ? raw.slice(separator.index + separator[0].length).trim() : "";
  const recommended =
    RECOMMENDED_MARKER.test(rawLabel) ||
    (!separator && RECOMMENDED_MARKER.test(raw)) ||
    RECOMMENDED_MARKER.test(rawTradeoff) ||
    RECOMMENDED_PREFIX.test(rawTradeoff);
  const cleanLabel = stripOuterBold(rawLabel.replace(RECOMMENDED_MARKER_GLOBAL, "").trim())
    .replaceAll("**", "")
    .trim();
  const cleanTradeoff = rawTradeoff
    .replace(RECOMMENDED_PREFIX, "")
    .replace(RECOMMENDED_MARKER_GLOBAL, "")
    .trim();
  if (!cleanLabel || cleanLabel.length > 500 || cleanTradeoff.length > 800) return;
  return {
    label: cleanLabel,
    ...(cleanTradeoff ? { tradeoff: cleanTradeoff } : {}),
    ...(recommended ? { recommended: true as const } : {}),
  };
}

/** Find the latest settled assistant reply in the current context (Build, Maintain, or chat). */
function latestDecisionReply(
  transcript: readonly SuggestionTranscriptItem[],
  outcome?: SessionSnapshot["lastRunOutcome"],
): SessionTranscriptMessage | undefined {
  if (outcome !== undefined && outcome !== "completed") return;
  for (let index = transcript.length - 1; index >= 0; index--) {
    const item = transcript[index];
    if (separatesSuggestionContext(item)) return;
    if (!item || item.kind !== "message") continue;
    if (item.role === "user") return;
    if (item.role === "assistant" && item.text.trim()) {
      return isCompleteReply(item) ? item : undefined;
    }
  }
}

/** Structured Decision blocks from the latest settled reply render a Decision Card,
 * whether triggered by Build, Maintain, or re-presented after chat brainstorming. */
export function suggestedDecision(
  transcript: readonly SuggestionTranscriptItem[],
  outcome?: SessionSnapshot["lastRunOutcome"],
): SuggestedDecision | undefined {
  const reply = latestDecisionReply(transcript, outcome);
  if (!reply) return;
  const text = reply.text.trimEnd();
  if (text.length > MAX_TASK_DRAFT_LENGTH || /<tool_call\b|<function=/i.test(text)) return;
  const lines = text.split(/\r?\n/);
  const firstDecisionIndex = lines.findIndex((line) => DECISION_HEADER.test(line.trim()));
  if (firstDecisionIndex < 0) return;
  const auditLines = lines.slice(0, firstDecisionIndex);
  const blockLines = lines.slice(firstDecisionIndex);
  if (blockLines.some((line) => /^\s*Task:/i.test(line) || /```|~~~/i.test(line))) return;

  const forks: DecisionFork[] = [];
  let current:
    { question: string; evidence?: string; rule?: string; options: DecisionOption[] } | undefined;
  let sawBlankSinceLastContent = false;
  let sawTrailingSignoff = false;

  const flush = () => {
    if (!current) return true;
    if (current.options.length < 2 || current.options.length > 5) return false;
    const seen = new Set<string>();
    for (const option of current.options) {
      const normalized = option.label.toLowerCase();
      if (seen.has(normalized)) return false;
      seen.add(normalized);
    }
    forks.push({
      question: current.question,
      ...(current.evidence ? { evidence: current.evidence } : {}),
      ...(current.rule ? { rule: current.rule } : {}),
      options: current.options,
    });
    current = undefined;
    return true;
  };

  for (const rawLine of blockLines) {
    const line = rawLine.trim();
    if (!line) {
      sawBlankSinceLastContent = true;
      continue;
    }
    if (sawTrailingSignoff) return;
    const header = DECISION_HEADER.exec(line);
    if (header) {
      if (!flush()) return;
      const rawQuestion = header[1] ?? "";
      const inlineEvidence = /\s+\*{0,2}Evidence:\*{0,2}[ \t]+(.+)$/i.exec(rawQuestion);
      const question = stripOuterBold(
        inlineEvidence ? rawQuestion.slice(0, inlineEvidence.index) : rawQuestion,
      )
        .replace(/\*+$/, "")
        .trim();
      const evidence = inlineEvidence
        ? stripOuterBold(inlineEvidence[1] ?? "")
            .replace(/\*+$/, "")
            .trim()
        : undefined;
      if (!question || question.length > 500 || (evidence !== undefined && evidence.length > 600)) {
        return;
      }
      current = { question, ...(evidence ? { evidence } : {}), options: [] };
      sawBlankSinceLastContent = false;
      continue;
    }
    if (!current) return;
    const evidence = EVIDENCE_HEADER.exec(line);
    if (evidence && current.options.length === 0 && !current.evidence) {
      const detail = stripOuterBold(evidence[1] ?? "")
        .replace(/\*+$/, "")
        .trim();
      if (!detail || detail.length > 600) return;
      current.evidence = detail;
      sawBlankSinceLastContent = false;
      continue;
    }
    const bullet = OPTION_BULLET.exec(line);
    if (bullet && !current.rule) {
      const option = parseDecisionOption(bullet[1] ?? "");
      if (!option) return;
      current.options.push(option);
      sawBlankSinceLastContent = false;
      continue;
    }
    const rule = RULE_HEADER.exec(line);
    if (rule && current.options.length >= 2 && !current.rule) {
      const detail = stripOuterBold(rule[1] ?? "")
        .replace(/\*+$/, "")
        .trim();
      if (!detail || detail.length > 500) return;
      current.rule = detail;
      sawBlankSinceLastContent = false;
      continue;
    }
    if (sawBlankSinceLastContent && current.options.length >= 2 && line.length <= 300) {
      sawTrailingSignoff = true;
      continue;
    }
    return;
  }
  if (!flush() || forks.length === 0 || forks.length > 3) return;
  return {
    messageId: reply.id,
    ...(reply.sourceMessageId ? { sourceMessageId: reply.sourceMessageId } : {}),
    audit: auditLines.join("\n").trim(),
    forks,
  };
}

/** Only an explicit, complete proposal can skip the rewrite. Keep free-form replies editable. */
export function suggestedTask(turn: ReturnType<typeof latestSuggestionTurn>) {
  if (!turn?.reply || turn.retry || turn.preparedTask) return;
  const text = turn.reply.text.trimEnd();
  const lines = text.split(/\r?\n/);
  const last = lines.pop() ?? "";
  const match = /^Task:[ \t]+(.+)$/i.exec(last);
  const task = match?.[1]?.trim();
  if (
    !task ||
    task.length > MAX_TASK_DRAFT_LENGTH ||
    /[?？]$/.test(task) ||
    /<tool_call\b|<function=|```|~~~/i.test(text) ||
    lines.some((line) => /^\s*Task:/i.test(line) || DECISION_HEADER.test(line.trim()))
  )
    return;
  return { messageId: turn.reply.id, reason: lines.join("\n").trimEnd(), text: task };
}

const TOOL_CALL_GUIDANCE =
  "Call the tools listed for this turn by their exact names. Return your recommendation in plain language. Do not print tool requests.";

export function retrySuggestionPrompt(turn: NonNullable<ReturnType<typeof latestSuggestionTurn>>) {
  const prompt = turn.prompt.text;
  return turn.reply && printedToolCall(turn.reply.text) && !prompt.endsWith(TOOL_CALL_GUIDANCE)
    ? prompt + "\n\n" + TOOL_CALL_GUIDANCE
    : prompt;
}

function isCompleteReply(reply: SessionTranscriptMessage | undefined): boolean {
  return Boolean(reply && !reply.incomplete && !printedToolCall(reply.text));
}

export interface AutoTaskVerificationResult {
  readonly ok: boolean;
  readonly reason?: string;
}

/**
 * Zero-config empirical verification gate for bounded Auto:
 * requires a clean completed run, a complete final reply, and no unrecovered tool failure
 * (including the final shell/bash verification command, if any ran).
 */
export function verifyAutoTaskTurn(
  transcript: readonly SuggestionTranscriptItem[],
  outcome?: SessionSnapshot["lastRunOutcome"],
): AutoTaskVerificationResult {
  if (outcome !== "completed") {
    return {
      ok: false,
      reason:
        outcome === "stopped"
          ? "Auto paused because the task was stopped."
          : "Auto paused because the task run did not finish cleanly.",
    };
  }

  let taskStartIndex = -1;
  for (let i = transcript.length - 1; i >= 0; i--) {
    const item = transcript[i];
    if (separatesSuggestionContext(item)) break;
    if (item?.kind === "message" && item.role === "user" && item.messageTag === CREATED_TASK_TAG) {
      taskStartIndex = i;
      break;
    }
  }
  if (taskStartIndex < 0) {
    return { ok: false, reason: "Auto paused: could not verify the completed task turn." };
  }

  let finalReply: SessionTranscriptMessage | undefined;
  let lastTool: SuggestionTranscriptToolItem | undefined;
  let lastBash: SuggestionTranscriptToolItem | undefined;

  for (let i = taskStartIndex + 1; i < transcript.length; i++) {
    const item = transcript[i];
    if (!item) continue;
    if (item.kind === "message" && item.role === "assistant" && item.text.trim()) {
      finalReply = item;
    } else if (item.kind === "tool") {
      lastTool = item;
      if (item.toolName.toLowerCase() === "bash") {
        lastBash = item;
      }
    }
  }

  if (!isCompleteReply(finalReply)) {
    return { ok: false, reason: "Auto paused: the task ended without a complete final reply." };
  }
  if (lastBash && lastBash.status !== "success") {
    return { ok: false, reason: "Auto paused: the final verification command failed." };
  }
  if (lastTool && lastTool.status !== "success") {
    return {
      ok: false,
      reason: `Auto paused: the last tool call (${lastTool.toolName}) failed.`,
    };
  }
  return { ok: true };
}
