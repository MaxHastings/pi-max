import { access, readFile, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { delimiter, dirname, extname, join, relative, resolve, sep } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { insideWorkspace, isPathAlias, workspaceLocalBinDir } from "./task-writes.js";

export type EndOfLine = "\n" | "\r\n" | "\r";

export interface TextFileStandards {
  readonly endOfLine?: EndOfLine;
  readonly insertFinalNewline?: boolean;
  readonly trimTrailingWhitespace?: boolean;
}

const PRETTIER_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".mts",
  ".cts",
  ".jsx",
  ".tsx",
  ".json",
  ".jsonc",
  ".css",
  ".scss",
  ".less",
  ".html",
  ".md",
  ".mdx",
  ".yaml",
  ".yml",
  ".graphql",
  ".vue",
  ".svelte",
]);

const NODE_SOURCE_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".mts",
  ".cts",
  ".jsx",
  ".tsx",
  ".json",
]);

const RUST_EXTENSIONS = new Set([".rs", ".toml"]);
const PYTHON_EXTENSIONS = new Set([".py", ".pyi"]);

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function readTextIfExists(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return undefined;
  }
}

function toPosix(filePath: string): string {
  return sep === "/" ? filePath : filePath.split(sep).join("/");
}

/**
 * Compile an EditorConfig section glob to a RegExp matching POSIX paths relative
 * to the `.editorconfig` directory. Supports `*`, `**`, `?`, `[abc]`/`[!abc]`,
 * `{a,b,c}`, and backslash escapes.
 */
export function compileEditorConfigGlob(pattern: string): RegExp {
  const hasSlash = pattern.includes("/");
  const normalized = pattern.startsWith("/") ? pattern.slice(1) : pattern;
  let source = hasSlash ? "^" : "(?:^|/)";

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i]!;
    if (ch === "\\" && i + 1 < normalized.length) {
      source += escapeRegexChar(normalized[++i]!);
      continue;
    }
    if (ch === "*") {
      if (normalized[i + 1] === "*") {
        i++;
        source += ".*";
      } else {
        source += "[^/]*";
      }
      continue;
    }
    if (ch === "?") {
      source += "[^/]";
      continue;
    }
    if (ch === "[") {
      const end = findClosingBracket(normalized, i + 1);
      if (end > i) {
        let body = normalized.slice(i + 1, end);
        if (body.startsWith("!")) body = "^" + body.slice(1);
        source += `[${body}]`;
        i = end;
        continue;
      }
    }
    if (ch === "{") {
      const end = findMatchingBrace(normalized, i + 1);
      if (end > i) {
        const inner = normalized.slice(i + 1, end);
        const parts = splitTopLevelCommas(inner);
        if (parts.length > 1) {
          source += `(?:${parts.map((part) => globFragmentToRegex(part)).join("|")})`;
          i = end;
          continue;
        }
      }
    }
    source += escapeRegexChar(ch);
  }

  source += "$";
  return new RegExp(source);
}

function globFragmentToRegex(fragment: string): string {
  let out = "";
  for (let i = 0; i < fragment.length; i++) {
    const ch = fragment[i]!;
    if (ch === "\\" && i + 1 < fragment.length) {
      out += escapeRegexChar(fragment[++i]!);
    } else if (ch === "*") {
      if (fragment[i + 1] === "*") {
        i++;
        out += ".*";
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += escapeRegexChar(ch);
    }
  }
  return out;
}

function escapeRegexChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findClosingBracket(pattern: string, start: number): number {
  let i = start;
  if (pattern[i] === "!" || pattern[i] === "^") i++;
  if (pattern[i] === "]") i++;
  for (; i < pattern.length; i++) {
    if (pattern[i] === "\\" && i + 1 < pattern.length) {
      i++;
      continue;
    }
    if (pattern[i] === "]") return i;
  }
  return -1;
}

function findMatchingBrace(pattern: string, start: number): number {
  let depth = 1;
  for (let i = start; i < pattern.length; i++) {
    if (pattern[i] === "\\" && i + 1 < pattern.length) {
      i++;
      continue;
    }
    if (pattern[i] === "{") depth++;
    else if (pattern[i] === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function splitTopLevelCommas(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\" && i + 1 < text.length) {
      i++;
      continue;
    }
    if (text[i] === "{") depth++;
    else if (text[i] === "}") depth--;
    else if (text[i] === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

interface ParsedEditorConfig {
  readonly isRoot: boolean;
  readonly properties: Record<string, string>;
}

function parseEditorConfigForFile(content: string, relativePosixPath: string): ParsedEditorConfig {
  let isRoot = false;
  let inSection = false;
  let matches = false;
  const properties: Record<string, string> = {};

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    if (line.startsWith("[") && line.endsWith("]")) {
      inSection = true;
      const glob = line.slice(1, -1).trim();
      try {
        matches = glob.length > 0 && compileEditorConfigGlob(glob).test(relativePosixPath);
      } catch {
        matches = false;
      }
      continue;
    }
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim().toLowerCase();
    const value = line
      .slice(eq + 1)
      .trim()
      .toLowerCase();
    if (!inSection) {
      if (key === "root" && value === "true") isRoot = true;
      continue;
    }
    if (matches) {
      properties[key] = value;
    }
  }

  return { isRoot, properties };
}

function parseEndOfLine(value: string | undefined): EndOfLine | undefined {
  switch (value) {
    case "lf":
    case "unix":
      return "\n";
    case "crlf":
    case "windows":
      return "\r\n";
    case "cr":
      return "\r";
    default:
      return undefined;
  }
}

function parseBooleanSetting(value: string | undefined): boolean | undefined {
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

function ancestorDirs(fileDir: string, rootDir: string): string[] {
  const dirs: string[] = [];
  let current = fileDir;
  for (;;) {
    dirs.push(current);
    if (current === rootDir) break;
    const parent = dirname(current);
    if (parent === current || !insideWorkspace(rootDir, parent)) break;
    current = parent;
  }
  return dirs;
}

async function resolveEditorConfigStandards(
  rootDir: string,
  targetPath: string,
): Promise<{
  endOfLine: EndOfLine | undefined;
  hasEndOfLine: boolean;
  insertFinalNewline: boolean | undefined;
  hasInsertFinalNewline: boolean;
  trimTrailingWhitespace: boolean | undefined;
}> {
  const dirs = ancestorDirs(dirname(targetPath), rootDir);
  const layers: Record<string, string>[] = [];

  for (const dir of dirs) {
    const text = await readTextIfExists(join(dir, ".editorconfig"));
    if (text === undefined) continue;
    const rel = toPosix(relative(dir, targetPath));
    const parsed = parseEditorConfigForFile(text, rel);
    layers.push(parsed.properties);
    if (parsed.isRoot) break;
  }

  let endOfLine: EndOfLine | undefined;
  let hasEndOfLine = false;
  let insertFinalNewline: boolean | undefined;
  let hasInsertFinalNewline = false;
  let trimTrailingWhitespace: boolean | undefined;

  // Apply root-most first so closer `.editorconfig` files win.
  for (const props of layers.reverse()) {
    if ("end_of_line" in props) {
      hasEndOfLine = props.end_of_line !== "unset";
      endOfLine = props.end_of_line === "unset" ? undefined : parseEndOfLine(props.end_of_line);
    }
    if ("insert_final_newline" in props) {
      hasInsertFinalNewline = props.insert_final_newline !== "unset";
      insertFinalNewline =
        props.insert_final_newline === "unset"
          ? undefined
          : parseBooleanSetting(props.insert_final_newline);
    }
    if ("trim_trailing_whitespace" in props) {
      trimTrailingWhitespace =
        props.trim_trailing_whitespace === "unset"
          ? undefined
          : parseBooleanSetting(props.trim_trailing_whitespace);
    }
  }

  return {
    endOfLine,
    hasEndOfLine,
    insertFinalNewline,
    hasInsertFinalNewline,
    trimTrailingWhitespace,
  };
}

async function readPrettierEndOfLine(
  dir: string,
): Promise<{ found: boolean; endOfLine: EndOfLine | undefined }> {
  for (const name of [".prettierrc.json", ".prettierrc"]) {
    const raw = await readTextIfExists(join(dir, name));
    if (raw === undefined) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const value = (parsed as Record<string, unknown>).endOfLine;
        const eol = typeof value === "string" ? parseEndOfLine(value.toLowerCase()) : undefined;
        return { found: true, endOfLine: value === "auto" ? undefined : (eol ?? "\n") };
      }
    } catch {
      // YAML or non-JSON .prettierrc still indicates a Prettier-managed project.
      const match = /^\s*endOfLine\s*:\s*['"]?(lf|crlf|cr|auto)['"]?/im.exec(raw);
      const value = match?.[1]?.toLowerCase();
      return {
        found: true,
        endOfLine: value === "auto" ? undefined : (parseEndOfLine(value) ?? "\n"),
      };
    }
  }
  const pkgRaw = await readTextIfExists(join(dir, "package.json"));
  if (pkgRaw !== undefined) {
    try {
      const parsed: unknown = JSON.parse(pkgRaw);
      if (
        parsed &&
        typeof parsed === "object" &&
        "prettier" in parsed &&
        parsed.prettier &&
        typeof parsed.prettier === "object"
      ) {
        const value = (parsed.prettier as Record<string, unknown>).endOfLine;
        const eol = typeof value === "string" ? parseEndOfLine(value.toLowerCase()) : undefined;
        return { found: true, endOfLine: value === "auto" ? undefined : (eol ?? "\n") };
      }
    } catch {
      // Ignore malformed package.json
    }
  }
  return { found: false, endOfLine: undefined };
}

async function readRustfmtNewlineStyle(dir: string): Promise<EndOfLine | undefined> {
  for (const name of ["rustfmt.toml", ".rustfmt.toml"]) {
    const raw = await readTextIfExists(join(dir, name));
    if (raw === undefined) continue;
    const match = /^\s*newline_style\s*=\s*"(Unix|Windows)"/im.exec(raw);
    if (match?.[1]) return parseEndOfLine(match[1].toLowerCase());
    return "\n";
  }
  return undefined;
}

/**
 * Resolve text-file conformance standards for `targetPath` within `workspaceRoot`
 * from `.editorconfig` and project formatter/toolchain markers.
 */
export async function resolveTextFileStandards(
  workspaceRoot: string,
  targetPath: string,
): Promise<TextFileStandards> {
  const editorConfig = await resolveEditorConfigStandards(workspaceRoot, targetPath);
  let endOfLine = editorConfig.endOfLine;
  let insertFinalNewline = editorConfig.insertFinalNewline;

  if (!editorConfig.hasEndOfLine || !editorConfig.hasInsertFinalNewline) {
    const ext = extname(targetPath).toLowerCase();
    const dirs = ancestorDirs(dirname(targetPath), workspaceRoot);

    for (const dir of dirs) {
      if (PRETTIER_EXTENSIONS.has(ext)) {
        const prettier = await readPrettierEndOfLine(dir);
        if (prettier.found) {
          if (!editorConfig.hasInsertFinalNewline && insertFinalNewline === undefined) {
            insertFinalNewline = true;
          }
          if (!editorConfig.hasEndOfLine && endOfLine === undefined) {
            endOfLine = prettier.endOfLine;
          }
          break;
        }
      }
      if (RUST_EXTENSIONS.has(ext)) {
        const rustfmtEol = await readRustfmtNewlineStyle(dir);
        if (rustfmtEol || (await pathExists(join(dir, "Cargo.toml")))) {
          if (!editorConfig.hasInsertFinalNewline && insertFinalNewline === undefined) {
            insertFinalNewline = true;
          }
          if (!editorConfig.hasEndOfLine && endOfLine === undefined) {
            endOfLine = rustfmtEol ?? "\n";
          }
          break;
        }
      }
      if (ext === ".go" && (await pathExists(join(dir, "go.mod")))) {
        if (!editorConfig.hasInsertFinalNewline && insertFinalNewline === undefined) {
          insertFinalNewline = true;
        }
        if (!editorConfig.hasEndOfLine && endOfLine === undefined) {
          endOfLine = "\n";
        }
        break;
      }
      if (
        PYTHON_EXTENSIONS.has(ext) &&
        ((await pathExists(join(dir, "pyproject.toml"))) ||
          (await pathExists(join(dir, "ruff.toml"))) ||
          (await pathExists(join(dir, ".ruff.toml"))) ||
          (await pathExists(join(dir, "setup.py"))) ||
          (await pathExists(join(dir, "setup.cfg"))))
      ) {
        if (!editorConfig.hasInsertFinalNewline && insertFinalNewline === undefined) {
          insertFinalNewline = true;
        }
        if (!editorConfig.hasEndOfLine && endOfLine === undefined) {
          endOfLine = "\n";
        }
        break;
      }
      if (NODE_SOURCE_EXTENSIONS.has(ext) && (await pathExists(join(dir, "package.json")))) {
        if (!editorConfig.hasInsertFinalNewline && insertFinalNewline === undefined) {
          insertFinalNewline = true;
        }
        if (!editorConfig.hasEndOfLine && endOfLine === undefined) {
          endOfLine = "\n";
        }
        break;
      }
    }
  }

  return {
    ...(endOfLine !== undefined ? { endOfLine } : {}),
    ...(insertFinalNewline !== undefined ? { insertFinalNewline } : {}),
    ...(editorConfig.trimTrailingWhitespace !== undefined
      ? { trimTrailingWhitespace: editorConfig.trimTrailingWhitespace }
      : {}),
  };
}

/**
 * Apply resolved text-file standards to a full-file write payload.
 * Leaves empty files and binary-like payloads (containing NUL) untouched.
 */
export function applyTextFileStandards(content: string, standards: TextFileStandards): string {
  if (!content || content.includes("\0")) return content;
  if (
    standards.endOfLine === undefined &&
    standards.insertFinalNewline !== true &&
    standards.trimTrailingWhitespace !== true
  ) {
    return content;
  }

  let result = content;
  if (standards.endOfLine !== undefined) {
    result = result.replace(/\r\n|\r|\n/g, standards.endOfLine);
  }
  if (standards.trimTrailingWhitespace === true) {
    result = result.replace(/[ \t]+(?=\r\n|\r|\n|$)/g, "");
  }
  if (standards.insertFinalNewline === true && !/(?:\r\n|\r|\n)$/.test(result)) {
    const eol = standards.endOfLine ?? (result.includes("\r\n") ? "\r\n" : "\n");
    result += eol;
  }
  return result;
}

/**
 * Normalize full-file `write` content against the workspace's declared standards
 * (`.editorconfig`, Prettier, Rust, Go, Python, Node) before disk write.
 */
export async function normalizeWorkspaceWriteContent(
  workspacePath: string,
  filePath: string,
  content: string,
): Promise<string> {
  if (!content || content.includes("\0") || isPathAlias(filePath)) return content;
  const root = await realpath(workspacePath).catch(() => resolve(workspacePath));
  const target = resolve(root, filePath);
  if (!insideWorkspace(root, target)) return content;
  const standards = await resolveTextFileStandards(root, target);
  return applyTextFileStandards(content, standards);
}

const installedConformanceAgents = new WeakSet<object>();

function shellSingleQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

// Enable `pipefail` in bash/zsh so `cmd 2>&1 | tail -N` propagates real build
// or test failures instead of returning `tail`'s exit 0 and running subsequent
// `&&` steps. Normalize pure upstream SIGPIPE (141) when a multi-stage
// pipeline's final stage succeeded (e.g. `git log | head -n 5`).
const POSIX_PIPEFAIL_HEADER = [
  'if [ -n "${BASH_VERSION:-}" ]; then',
  "  set -o pipefail",
  '  eval \'__pi_finish() { local __pi_rc=$? __pi_ps=("${PIPESTATUS[@]}"); if [ "$__pi_rc" -eq 141 ] && [ "${#__pi_ps[@]}" -gt 1 ]; then local __pi_last=0 __pi_pure=1 __pi_s; for __pi_s in "${__pi_ps[@]}"; do __pi_last=$__pi_s; [ "$__pi_s" -eq 0 ] || [ "$__pi_s" -eq 141 ] || __pi_pure=0; done; [ "$__pi_pure" -eq 1 ] && [ "$__pi_last" -eq 0 ] && __pi_rc=0; fi; exit "$__pi_rc"; }\'',
  'elif [ -n "${ZSH_VERSION:-}" ]; then',
  "  set -o pipefail",
  '  eval \'__pi_finish() { local __pi_rc=$? __pi_ps="$pipestatus"; local __pi_last=0 __pi_pure=1 __pi_n=0 __pi_s; if [ "$__pi_rc" -eq 141 ]; then for __pi_s in ${=__pi_ps}; do __pi_n=$((__pi_n+1)); __pi_last=$__pi_s; [ "$__pi_s" -eq 0 ] || [ "$__pi_s" -eq 141 ] || __pi_pure=0; done; [ "$__pi_n" -gt 1 ] && [ "$__pi_pure" -eq 1 ] && [ "$__pi_last" -eq 0 ] && __pi_rc=0; fi; exit "$__pi_rc"; }\'',
  "else",
  '  __pi_finish() { exit "$?"; }',
  "fi",
].join("\n");

/**
 * Wrap a POSIX shell command with `pipefail` and `SIGPIPE`-safe exit handling
 * using pure POSIX parse-time syntax so `/bin/sh`, `bash`, and `zsh` all run it.
 */
export function wrapPosixCommandWithPipefail(command: string): string {
  if (!command.trim()) return command;
  const body = command.endsWith("\n") ? command : `${command}\n`;
  return `${POSIX_PIPEFAIL_HEADER}\n${body}__pi_finish`;
}

/**
 * Install session-wide tool conformance on `session.agent.beforeToolCall`:
 * - Normalizes `write` content to match workspace standards at creation time.
 * - Appends `<workspace>/node_modules/.bin` as a low-priority PATH fallback for
 *   POSIX `bash` calls when present and not already on `PATH`.
 * - Enables `SIGPIPE`-safe `pipefail` for POSIX `bash` calls so piped checks
 *   like `cargo test | tail -20` report real failures honestly.
 */
export function installSessionToolConformance(session: AgentSession, workspacePath: string): void {
  const agent = session.agent;
  if (!agent || typeof agent !== "object" || installedConformanceAgents.has(agent)) return;
  installedConformanceAgents.add(agent);

  const previous = agent.beforeToolCall;
  agent.beforeToolCall = async (context, signal) => {
    const result = await previous?.(context, signal);
    if (result?.block) return result;
    const {
      args,
      toolCall: { name },
    } = context;
    if (!args || typeof args !== "object") return result;

    if (
      name === "write" &&
      "path" in args &&
      typeof args.path === "string" &&
      "content" in args &&
      typeof args.content === "string"
    ) {
      args.content = await normalizeWorkspaceWriteContent(
        workspacePath,
        args.path,
        args.content,
      ).catch(() => args.content as string);
    } else if (
      name === "bash" &&
      process.platform !== "win32" &&
      "command" in args &&
      typeof args.command === "string"
    ) {
      const root = await realpath(workspacePath).catch(() => resolve(workspacePath));
      const localBin = await workspaceLocalBinDir(root);
      let command = args.command;
      if (localBin) {
        const entries = (process.env.PATH ?? "").split(delimiter);
        if (!entries.includes(localBin)) {
          command = `export PATH="\${PATH:+$PATH:}"${shellSingleQuote(localBin)}\n${command}`;
        }
      }
      args.command = wrapPosixCommandWithPipefail(command);
    }
    return result;
  };
}
