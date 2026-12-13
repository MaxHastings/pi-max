import { expect, test } from "@playwright/test";
import { CREATED_TASK_TAG } from "../../contracts/code-suggestion";
import {
  DEFAULT_SUGGESTION_PROMPTS,
  approvedTask,
  approvedTaskText,
  retryTaskText,
} from "../../contracts/suggestion-prompts";
import { SUGGESTION_MESSAGE_TAGS, discoveryReference } from "../../contracts/suggestion-turn";

const approved = (text: string) => ({
  kind: "message" as const,
  role: "user" as const,
  id: "u1",
  createdAt: "2026-09-24T00:00:00Z",
  messageTag: CREATED_TASK_TAG,
  text: approvedTask(DEFAULT_SUGGESTION_PROMPTS.start, text),
});

test("an approved task recovers its own wording after a steer and a Stop", () => {
  const task = "Wire Retry task on the user bubble and verify the review editor.";
  // A steer lands during the run, tool rows follow, then the run stops. The approved row keeps
  // offering only its own wording, long after the run ended.
  const transcript = [
    approved(task),
    { role: "user" as const, steering: true, text: "Also keep the draft." },
    { role: "assistant" as const, text: "Working on it." },
  ];
  expect(retryTaskText(transcript[0]!)).toBe(task);
  expect(retryTaskText(transcript[1]!)).toBeUndefined();
  expect(retryTaskText(transcript[2]!)).toBeUndefined();
});

test("a retry never carries the hidden start instructions or the reference", () => {
  const task = "Recover the approved wording for review.";
  const row = approved(task);
  const recovered = retryTaskText(row)!;
  expect(recovered).toBe(task);
  expect(recovered).not.toContain(DEFAULT_SUGGESTION_PROMPTS.start);
  expect(recovered).not.toContain("Approved task");
  // The card wording is unchanged for the changes card that already reads it.
  expect(approvedTaskText(row.text)).toBe(task);
});

test("a retry never borrows a newer suggestion's discovery context", () => {
  const task = "Wire Retry task on the user bubble.";
  const transcript = [
    approved(task),
    { kind: "message" as const, role: "assistant" as const, text: "Working on it." },
    {
      kind: "message" as const,
      role: "user" as const,
      messageTag: SUGGESTION_MESSAGE_TAGS["next-step"],
      text: DEFAULT_SUGGESTION_PROMPTS["next-step"],
    },
  ];
  // A newer Build suggestion keeps its own discovery context for its review flow...
  expect(discoveryReference(transcript)).toContain("Original discovery request (context only)");
  // ...but the older approved row recovers only its own wording, so nothing newer attaches to it.
  expect(retryTaskText(transcript[0]!)).toBe(task);
  expect(retryTaskText(transcript[0]!)).not.toContain("Original discovery request");
});

test("only approved tasks offer a retry", () => {
  const base = { role: "user" as const, text: "hello" };
  expect(retryTaskText({ ...base })).toBeUndefined();
  expect(retryTaskText({ ...base, steering: true })).toBeUndefined();
  expect(retryTaskText({ ...base, messageTag: CREATED_TASK_TAG })).toBeUndefined();
  expect(retryTaskText({ ...base, messageTag: "pi-gui.task.start", text: "   " })).toBeUndefined();
  expect(
    retryTaskText({ ...base, role: "assistant", messageTag: CREATED_TASK_TAG, text: "done" }),
  ).toBeUndefined();
});

test("a customized start prompt still recovers the approved wording", () => {
  const task = "Shorten the sidebar labels.";
  const custom = "Finish the job carefully, then report.";
  expect(
    retryTaskText({ role: "user", messageTag: CREATED_TASK_TAG, text: approvedTask(custom, task) }),
  ).toBe(task);
});
