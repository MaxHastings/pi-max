import assert from "node:assert/strict";
import { test } from "node:test";
import { measureTurns } from "./turns.mjs";

const message = (ms, role, fields = {}) => ({
  type: "message",
  timestamp: new Date(ms).toISOString(),
  message: { role, ...fields },
});
const call = (id, name, args) => ({ type: "toolCall", id, name, arguments: args });
const reply = (ms, ...content) =>
  message(ms, "assistant", { content, stopReason: content.length ? "toolUse" : "stop" });
const result = (ms, toolCallId, text, isError = false) =>
  message(ms, "toolResult", {
    toolCallId,
    content: [{ type: "text", text }],
    isError,
    durationMs: 2,
  });

test("turn timing ignores human pauses and counts only successful direct edits", () => {
  const read = (id) => call(id, "read", { path: "secret/path", offset: 3, limit: 2 });
  const turns = measureTurns([
    {
      type: "custom",
      customType: "pi-gui.user-message-tag",
      data: { messageTag: "pi-gui.suggestion.build" },
    },
    message(0, "user"),
    reply(20, read("a")),
    result(22, "a", "private"),
    reply(50),
    message(900, "system"),
    message(1000, "user"),
    reply(1010, read("b"), call("c", "read", { path: "secret/path", offset: 5, limit: 3 })),
    result(1012, "c", "next"),
    result(1013, "b", "private"),
    reply(1020, call("d", "read", { path: "secret/path", offset: 4, limit: 3 })),
    result(1022, "d", "overlap"),
    reply(1030, call("e", "write", {})),
    result(1032, "e", "blocked", true),
    reply(1050, call("f", "edit", {})),
    result(1052, "f", "ok"),
    reply(1060, call("g", "edit", { path: "other" })),
    result(1062, "g", "ok"),
    reply(1100),
  ]);
  const [discovery, task] = turns;
  assert.equal(discovery.action, "pi-gui.suggestion.build");
  assert.equal(discovery.elapsedMs, 50);
  assert.equal(discovery.firstEditMs, null);
  assert.equal(task.action, "user");
  assert.equal(task.elapsedMs, 100);
  assert.equal(task.firstEditMs, 52);
  assert.equal(task.afterLastEditMs, 38);
  assert.equal(task.toolMs, 12);
  assert.equal(task.reads, 3);
  assert.equal(task.overlappingReads, 1);
  assert.equal(task.priorTurnReads, 1);
  assert.doesNotMatch(JSON.stringify(turns), /secret|private/);
});

test("an unchanged failure, successful retry and changed output have different counts", () => {
  const bash = (id) => call(id, "bash", { command: "check" });
  const [turn] = measureTurns([
    message(0, "user"),
    reply(2, bash("a")),
    result(4, "a", "failed", true),
    reply(6, bash("b")),
    result(8, "b", "failed", true),
    reply(10, bash("c")),
    result(12, "c", "passed"),
    reply(14, bash("d")),
    result(16, "d", "different"),
    reply(20),
  ]);
  assert.equal(turn.errors, 2);
  assert.equal(turn.repeatedCalls, 3);
  assert.equal(turn.identicalResults, 1);
  assert.equal(turn.repeatedFailures, 1);
  assert.equal(turn.successfulRetries, 1);
  assert.equal(turn.afterLastEditMs, null);
});

test("partial traces, interruptions and session boundaries retain unknowns", () => {
  const read = call("a", "read", { path: "same" });
  const [partial, aborted] = measureTurns([
    message(0, "user"),
    reply(20, read),
    result(22, "a", "contents"),
    { type: "session" },
    message(100, "user"),
    reply(110, read),
    result(112, "a", "contents"),
    message(120, "assistant", { content: [], stopReason: "aborted" }),
  ]);
  assert.equal(partial.elapsedMs, null);
  assert.equal(partial.stop, "incomplete");
  assert.equal(aborted.elapsedMs, 20);
  assert.equal(aborted.stop, "aborted");
  assert.equal(aborted.priorTurnReads, 0);
});
