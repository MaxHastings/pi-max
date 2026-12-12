import { readFileSync } from "node:fs";

// Inspect the persisted conversation offline. Keep paths, commands, tool output
// and user text out of the additional report.
export function traceTurns(file) {
  return measureTurns(
    readFileSync(file, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line)),
  );
}

export function measureTurns(entries) {
  const turns = [];
  let tag;
  let current;
  let previousReads;
  function finish() {
    if (!current) return;
    const reads = new Set();
    turns.push(summarize(current, turns.length + 1, previousReads, reads));
    previousReads = reads;
    current = undefined;
  }
  for (const entry of entries) {
    if (entry.type === "session") {
      finish();
      previousReads = undefined;
      tag = undefined;
    }
    if (entry.customType === "pi-gui.user-message-tag") tag = entry.data?.messageTag;
    if (entry.type !== "message") continue;
    if (entry.message.role === "user") {
      finish();
      current = { action: tag ?? "user", events: [] };
      tag = undefined;
    }
    current?.events.push(entry);
  }
  finish();
  return turns;
}

function summarize({ action, events }, turn, previousReads, reads) {
  const start = Date.parse(events[0].timestamp);
  const calls = new Map();
  const seen = new Set();
  const results = new Set();
  const failed = new Set();
  const windows = new Map();
  const stats = {
    turn,
    action,
    stop: "incomplete",
    elapsedMs: null,
    firstEditMs: null,
    afterLastEditMs: null,
    tools: 0,
    toolMs: 0,
    errors: 0,
    repeatedCalls: 0,
    identicalResults: 0,
    repeatedFailures: 0,
    successfulRetries: 0,
    reads: 0,
    overlappingReads: 0,
    priorTurnReads: 0,
  };
  let lastEdit;
  for (const { message, timestamp } of events) {
    const elapsed = Date.parse(timestamp) - start;
    if (message.role === "assistant") {
      for (const part of message.content ?? []) {
        if (part.type === "toolCall") calls.set(part.id, part);
      }
      if (message.stopReason && message.stopReason !== "toolUse") {
        stats.stop = message.stopReason;
        if (elapsed >= 0) stats.elapsedMs = elapsed;
      }
    }
    if (message.role !== "toolResult") continue;
    stats.tools++;
    stats.toolMs += message.durationMs ?? 0;
    if (message.isError) stats.errors++;
    const call = calls.get(message.toolCallId);
    if (!call) continue;
    const key = JSON.stringify([call.name, call.arguments]);
    const result = JSON.stringify([key, !!message.isError, message.content]);
    if (seen.has(key)) stats.repeatedCalls++;
    if (results.has(result)) stats.identicalResults++;
    seen.add(key);
    results.add(result);
    if (message.isError) {
      if (failed.has(key)) stats.repeatedFailures++;
      failed.add(key);
      continue;
    }
    if (failed.delete(key)) stats.successfulRetries++;
    if ((call.name === "edit" || call.name === "write") && elapsed >= 0) {
      stats.firstEditMs ??= elapsed;
      lastEdit = elapsed;
    }
    if (call.name !== "read") continue;
    stats.reads++;
    reads.add(result);
    if (previousReads?.has(result)) stats.priorTurnReads++;
    // Requested ranges, not actual returned lines. A default read may be truncated.
    const { path, offset = 1, limit = Infinity } = call.arguments ?? {};
    if (typeof path !== "string") continue;
    const ranges = windows.get(path) ?? [];
    if (ranges.some(([from, to]) => offset < to && from < offset + limit)) stats.overlappingReads++;
    ranges.push([offset, offset + limit]);
    windows.set(path, ranges);
  }
  if (lastEdit !== undefined && stats.elapsedMs !== null && stats.elapsedMs >= lastEdit)
    stats.afterLastEditMs = stats.elapsedMs - lastEdit;
  return stats;
}

if (import.meta.main) console.table(traceTurns(process.argv[2]));
