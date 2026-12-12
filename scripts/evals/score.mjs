import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Run each behavioral assertion against a fresh module instance, outside the runner.
export function grade(task, cwd) {
  const results = {};
  const files = { ...task.files, ...task.dirty };
  const editable = task.editable ?? ["app.mjs"];
  if (!editable.length) {
    results["no additions"] = readdirSync(cwd).every(
      (name) => name === ".git" || Object.hasOwn(files, name),
    );
  }
  for (const [file, initial] of Object.entries(files)) {
    if (editable.includes(file)) continue;
    const path = join(cwd, file);
    results["preserve " + file] =
      !!lstatSync(path, { throwIfNoEntry: false })?.isFile() &&
      readFileSync(path, "utf8") === initial;
  }
  for (const [name, check] of Object.entries(task.checks)) {
    const script = `import assert from 'node:assert/strict';
    import * as app from './app.mjs';
    ${check}
    console.log("check completed");`;
    const run = spawnSync(
      process.execPath,
      ["--permission", "--allow-fs-read=" + realpathSync(cwd), "--input-type=module", "-e", script],
      { cwd, env: {}, timeout: 3000, killSignal: "SIGKILL", encoding: "utf8" },
    );
    if (run.error && run.error.code !== "ETIMEDOUT") throw run.error;
    results[name] = run.status === 0 && run.stdout.trim().endsWith("check completed");
  }
  return results;
}

export function measure(entries, provider, model, thinking) {
  const messages = entries.filter((e) => e.type === "message").map((e) => e.message);
  const replies = messages.filter((m) => m.role === "assistant");
  const tools = messages.filter((m) => m.role === "toolResult");
  const calls = replies.flatMap((m) => m.content).filter((c) => c.type === "toolCall");
  const commands = calls.filter((c) => c.name === "bash").map((c) => c.arguments.command);
  const level = entries.filter((e) => e.type === "thinking_level_change").at(-1)?.thinkingLevel;
  const stop = messages.at(-1)?.stopReason;
  const valid =
    level === thinking &&
    replies.length > 0 &&
    replies.every((m) => m.provider === provider && m.model === model) &&
    stop === "stop";
  const nodeEvidence = calls.some(
    (c) =>
      c.name === "bash" &&
      /\bnode\s/.test(c.arguments.command) &&
      tools.some((t) => t.toolCallId === c.id && !t.isError),
  );
  const baseline = calls.findIndex(
    (c) => c.name === "bash" && /\bnode\s+--test\b/.test(c.arguments.command),
  );
  const rerun = calls.findLastIndex(
    (c) => c.name === "bash" && /\bnode\s+--test\b/.test(c.arguments.command),
  );
  const baselineEvidence =
    baseline >= 0 &&
    calls.slice(baseline + 1, rerun).some((c) => ["edit", "write", "bash"].includes(c.name));
  return {
    nodeEvidence,
    baselineEvidence,
    valid,
    level,
    tools: tools.length,
    toolErrors: tools.filter((m) => m.isError).length,
    repeats: commands.length - new Set(commands).size,
    tokens: replies.reduce((sum, m) => sum + m.usage.totalTokens, 0),
    stop,
  };
}

export function score(task, cwd, metrics, status) {
  const checks = grade(task, cwd);
  if (task.requireNode) checks["node evidence"] = metrics.nodeEvidence;
  if (task.requireBaseline) checks["before and after"] = metrics.baselineEvidence;
  if (status === "finished")
    status = !metrics.valid ? "error" : Object.values(checks).every(Boolean) ? "pass" : "fail";
  return { status, checks };
}
