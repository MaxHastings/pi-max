import type { SessionTranscriptMessage } from "@pi-gui/session-driver";
import { expect, test } from "@playwright/test";
import { CREATED_TASK_TAG } from "../../contracts/code-suggestion";
import { appendDirectionDecisions } from "../../contracts/project-direction";
import {
  decisionReplyBody,
  decisionReplyMessage,
  DELEGATE_DECISION_INSTRUCTION,
  digDeeperDecisionMessage,
} from "../../contracts/suggestion-prompts";
import {
  discoveryReference,
  retrySuggestionPrompt,
  isUntitledDiscovery,
  latestSuggestionTurn,
  suggestedDecision,
  suggestedTask,
  SUGGESTION_MESSAGE_TAGS,
  verifyAutoTaskTurn,
} from "../../contracts/suggestion-turn";

function message(role: "user" | "assistant", text: string): SessionTranscriptMessage {
  return { kind: "message", id: role, role, text, createdAt: "2026-01-01T00:00:00Z" };
}

test("printed tool calls offer retry while tagged turns with arbitrary wording remain actionable", () => {
  const prompt = {
    ...message("user", "A custom Build prompt"),
    messageTag: SUGGESTION_MESSAGE_TAGS["next-step"],
  };
  const rawReply = message("assistant", "  <tool_call>\n<function=read>\n</tool_call>");
  expect(latestSuggestionTurn([prompt, rawReply])?.retry).toBe(true);

  const reply = message("assistant", "Add a keyboard shortcut to reopen the last file.");
  const previousRequest = {
    ...message("user", "A custom follow-up"),
    messageTag: SUGGESTION_MESSAGE_TAGS.another,
  };
  expect(latestSuggestionTurn([previousRequest, reply])?.retry).toBe(false);
  expect(latestSuggestionTurn([message("user", prompt.text), reply])).toBeUndefined();
});

test("only a single explicit final task from settled discovery offers direct approval", () => {
  const prompt = { ...message("user", "Explore"), messageTag: SUGGESTION_MESSAGE_TAGS.maintain };
  const turn = (text: string) =>
    latestSuggestionTurn([prompt, message("assistant", text)], "completed");
  expect(suggestedTask(turn("Reason.\r\n\r\nTask: Check a file. "))).toEqual({
    messageId: "assistant",
    reason: "Reason.",
    text: "Check a file.",
  });
  for (const reply of [
    "What next?",
    "Task: ",
    "Task: Restart?",
    "Task: a\nTask: b",
    "Task: first\nthen more",
    "Task: <tool_call>",
    "Task: " + "a".repeat(16001),
  ]) {
    expect(suggestedTask(turn(reply))).toBeUndefined();
  }
  const valid = message("assistant", "Task: Change something.");
  expect(suggestedTask(latestSuggestionTurn([message("user", "chat"), valid]))).toBeUndefined();
  expect(suggestedTask(latestSuggestionTurn([prompt, valid], "stopped"))).toBeUndefined();
  expect(
    suggestedTask(latestSuggestionTurn([prompt, { ...valid, incomplete: true }])),
  ).toBeUndefined();
});

test("a suggestion before the latest fresh context is no longer actionable", () => {
  const earlier = {
    ...message("user", "Prior task"),
    messageTag: SUGGESTION_MESSAGE_TAGS.maintain,
  };
  const divider = { kind: "summary", freshContext: true } as const;
  const reply = message("assistant", "Add a file history.");
  expect(latestSuggestionTurn([earlier, reply, divider])).toBeUndefined();
});

test("only name discovery threads on their first task", () => {
  const build = {
    ...message("user", "Custom prompt"),
    messageTag: SUGGESTION_MESSAGE_TAGS["next-step"],
  };
  expect(isUntitledDiscovery("Build", [build])).toBe(true);
  expect(isUntitledDiscovery("Maintain", [build])).toBe(false);
  expect(isUntitledDiscovery("Build", [message("user", "Earlier chat"), build])).toBe(false);
  expect(isUntitledDiscovery("Build", [build, { ...build, messageTag: "pi-gui.task.start" }])).toBe(
    false,
  );
});

test("task scope follows alternatives and strips tool recovery instructions", () => {
  const root = {
    ...message(
      "user",
      "Project direction: Keep data local.\n\nCode excerpt in app.ts:4:\n    const data = [];",
    ),
    messageTag: SUGGESTION_MESSAGE_TAGS.maintain,
  };
  const malformed = message("assistant", "<tool_call>");
  const retry = { ...root, text: retrySuggestionPrompt(latestSuggestionTurn([root, malformed])!) };
  const follow = {
    ...message("user", "Another idea"),
    messageTag: SUGGESTION_MESSAGE_TAGS.another,
  };
  const divider = { kind: "contextBoundary" } as const;
  expect(discoveryReference([divider, retry, follow, follow])).toBe(
    "Original discovery request (context only)\n" + root.text,
  );
  expect(discoveryReference([root, divider, follow])).toBeUndefined();
  expect(discoveryReference([root, message("user", "Unrelated"), follow])).toBeUndefined();
  const long = discoveryReference([{ ...root, text: "x".repeat(17000) + root.text }])!;
  expect(long.length).toBeLessThanOrEqual(16000);
  expect(long).toContain("excerpt omitted");
  expect(long.endsWith(root.text)).toBe(true);
});

test("structured Decision blocks parse cleanly and reject malformed or mixed replies", () => {
  const prompt = {
    ...message("user", "Build direction"),
    messageTag: SUGGESTION_MESSAGE_TAGS["next-step"],
  };
  const turn = (text: string) =>
    latestSuggestionTurn([prompt, message("assistant", text)], "completed");
  const decision = (text: string) =>
    suggestedDecision([prompt, message("assistant", text)], "completed");

  const multi = [
    "Checked the empty Rust workspace against the chess engine direction.",
    "",
    "**Decision 1:** How should the engine be used first?",
    "Evidence: No CLI or protocol exists yet.",
    "- **UCI protocol** (Recommended) — Plugs straight into chess GUIs.",
    "- Interactive CLI — Play directly in the terminal.",
    "",
    "Decision: Which board representation?",
    "1. Bitboards [Recommended] - Best performance ceiling in Rust.",
    "2. 8x8 mailbox — Simpler initial implementation.",
  ].join("\n");

  expect(decision(multi)).toEqual({
    messageId: "assistant",
    audit: "Checked the empty Rust workspace against the chess engine direction.",
    forks: [
      {
        question: "How should the engine be used first?",
        evidence: "No CLI or protocol exists yet.",
        options: [
          {
            label: "UCI protocol",
            tradeoff: "Plugs straight into chess GUIs.",
            recommended: true,
          },
          {
            label: "Interactive CLI",
            tradeoff: "Play directly in the terminal.",
          },
        ],
      },
      {
        question: "Which board representation?",
        options: [
          {
            label: "Bitboards",
            tradeoff: "Best performance ceiling in Rust.",
            recommended: true,
          },
          {
            label: "8x8 mailbox",
            tradeoff: "Simpler initial implementation.",
          },
        ],
      },
    ],
  });
  expect(suggestedTask(turn(multi))).toBeUndefined();

  const mixed = [
    "Decision: Pick one?",
    "- Option A — Fast.",
    "- Option B — Safe.",
    "",
    "Task: Do option A.",
  ].join("\n");
  expect(decision(mixed)).toBeUndefined();
  expect(suggestedTask(turn(mixed))).toBeUndefined();

  const withSignoff = [
    "Observed a collision between the direction and the existing Rust crate.",
    "",
    "Decision: Is the product a calculator or a web chess app? Evidence: Only Rust chess code exists.",
    "- **Web chess app** (browser) — Recommended: Matches existing code.",
    "- Calculator web app: starts fresh in a clean directory (fastest to a first observable prototype without legacy code, though it abandons the existing Rust engine and requires building the entire calculation pipeline from scratch without reusing existing tests or modules).",
    "",
    "Please answer above and I'll propose a single, complete implementation step.",
  ].join("\n");
  expect(decision(withSignoff)).toEqual({
    messageId: "assistant",
    audit: "Observed a collision between the direction and the existing Rust crate.",
    forks: [
      {
        question: "Is the product a calculator or a web chess app?",
        evidence: "Only Rust chess code exists.",
        options: [
          {
            label: "Web chess app (browser)",
            tradeoff: "Matches existing code.",
            recommended: true,
          },
          {
            label:
              "Calculator web app: starts fresh in a clean directory (fastest to a first observable prototype without legacy code, though it abandons the existing Rust engine and requires building the entire calculation pipeline from scratch without reusing existing tests or modules).",
          },
        ],
      },
    ],
  });

  for (const invalid of [
    "Decision: Only one option?\n- Just one — Not a fork.",
    "Decision: Duplicate?\n- Same — A.\n- same — B.",
    "Decision: Trailing prose without blank line?\n- A — One.\n- B — Two.\nSome extra essay line.",
    "Decision: Multi-line trailing essay?\n- A — One.\n- B — Two.\n\nLine one.\nLine two.",
    "Decision: Code fence?\n- A — ```ts```.\n- B — Clean.",
    "Decision: 1?\n- A\n- B\nDecision: 2?\n- A\n- B\nDecision: 3?\n- A\n- B\nDecision: 4?\n- A\n- B",
  ]) {
    expect(decision(invalid)).toBeUndefined();
  }

  // Re-presented Decision blocks after ordinary chat brainstorming still render a Decision Card.
  expect(
    suggestedDecision(
      [message("user", "ask me the questions again"), message("assistant", multi)],
      "completed",
    )?.forks,
  ).toHaveLength(2);
  // Sending a new message, stopping, or starting fresh context clears the active Decision Card.
  expect(
    suggestedDecision([prompt, message("assistant", multi), message("user", "wait")], "completed"),
  ).toBeUndefined();
  expect(
    suggestedDecision(
      [prompt, message("assistant", multi), { kind: "contextBoundary" }],
      "completed",
    ),
  ).toBeUndefined();
  expect(suggestedDecision([prompt, message("assistant", multi)], "stopped")).toBeUndefined();
});

test("decision replies continue discovery, carry choices into task reference, and enrich direction", () => {
  const root = {
    ...message("user", "Project direction: Build a chess engine in Rust."),
    messageTag: SUGGESTION_MESSAGE_TAGS["next-step"],
  };
  const decideMsg = {
    ...message(
      "user",
      decisionReplyMessage([
        { question: "How should the engine be used first?", choice: "UCI protocol" },
        { question: "Board representation?", choice: "Bitboards" },
      ]),
    ),
    messageTag: SUGGESTION_MESSAGE_TAGS.decide,
  };
  const resolved = message(
    "assistant",
    "Ready to build the bitboard foundation.\n\nTask: Create src/bitboard.rs and verify with cargo test.",
  );

  const turn = latestSuggestionTurn([root, decideMsg, resolved], "completed");
  expect(suggestedTask(turn)?.text).toBe("Create src/bitboard.rs and verify with cargo test.");
  expect(decisionReplyBody(decideMsg.text)).toBe(
    "- How should the engine be used first: UCI protocol\n- Board representation: Bitboards",
  );
  expect(decisionReplyBody(DELEGATE_DECISION_INSTRUCTION)).toBe("Let Pi decide based on the repo.");
  expect(decisionReplyBody(digDeeperDecisionMessage("Which UI family?"))).toBeUndefined();

  const ref = discoveryReference([root, decideMsg, resolved]);
  expect(ref).toContain("Original discovery request (context only)\n" + root.text);
  expect(ref).toContain(
    "Director decisions:\n- How should the engine be used first: UCI protocol\n- Board representation: Bitboards",
  );

  const updated = appendDirectionDecisions(
    { text: "Build a chess engine in Rust.", objectives: ["Ship UCI"], focus: 0 },
    [
      { question: "How should the engine be used first?", choice: "UCI protocol" },
      { question: "How should the engine be used first?", choice: "UCI protocol" },
    ],
  );
  expect(updated).toEqual({
    text: "Build a chess engine in Rust.\n- How should the engine be used first: UCI protocol",
    objectives: ["Ship UCI"],
    focus: 0,
  });
  expect(
    appendDirectionDecisions(updated, [
      { question: "How should the engine be used first?", choice: "UCI protocol" },
    ]),
  ).toEqual(updated);
});

test("verifyAutoTaskTurn enforces clean completion and empirical tool verification", () => {
  const taskUser = {
    ...message("user", "Approved task:\nAdd tests."),
    messageTag: CREATED_TASK_TAG,
  };
  const okReply = message("assistant", "Added tests and verified with cargo test.");
  const tool = (toolName: string, status: "success" | "error") => ({
    kind: "tool" as const,
    toolName,
    status,
  });

  // Clean task with passing bash check
  expect(
    verifyAutoTaskTurn(
      [taskUser, tool("write", "success"), tool("bash", "success"), okReply],
      "completed",
    ),
  ).toEqual({ ok: true });

  // Earlier failed bash recovered by a later passing bash check
  expect(
    verifyAutoTaskTurn(
      [taskUser, tool("bash", "error"), tool("edit", "success"), tool("bash", "success"), okReply],
      "completed",
    ),
  ).toEqual({ ok: true });

  // Final bash check failed -> pause Auto
  expect(
    verifyAutoTaskTurn(
      [taskUser, tool("write", "success"), tool("bash", "error"), okReply],
      "completed",
    ).ok,
  ).toBe(false);

  // Last tool call failed even after a passing bash -> pause Auto
  expect(
    verifyAutoTaskTurn(
      [taskUser, tool("bash", "success"), tool("edit", "error"), okReply],
      "completed",
    ).ok,
  ).toBe(false);

  // Non-completed outcome or incomplete reply -> pause Auto
  expect(verifyAutoTaskTurn([taskUser, okReply], "failed").ok).toBe(false);
  expect(verifyAutoTaskTurn([taskUser, okReply], "stopped").ok).toBe(false);
  expect(verifyAutoTaskTurn([taskUser, { ...okReply, incomplete: true }], "completed").ok).toBe(
    false,
  );
});
