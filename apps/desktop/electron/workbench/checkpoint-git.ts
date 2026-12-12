import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { devNull } from "node:os";
import type { CheckpointCaptureLimits } from "./checkpoint-store";
import { isolatedGitEnvironment } from "../platform/files/git-environment";

export class CaptureError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function git(
  cwd: string,
  args: readonly string[],
  signal: AbortSignal,
  input?: Buffer,
  extraEnv: Record<string, string> = {},
  maxBuffer = 16 * 1024 * 1024,
): Promise<Buffer> {
  return new Promise((accept, reject) => {
    const child = execFile(
      "git",
      [
        "-c",
        "core.fsmonitor=false",
        "-c",
        "core.untrackedCache=false",
        "-c",
        `core.hooksPath=${process.platform === "win32" ? "NUL" : "/dev/null"}`,
        ...args,
      ],
      {
        cwd,
        // Keep normal global/system exclude configuration, but never inherited Git repository overrides.
        env: isolatedGitEnvironment({
          LC_ALL: "C",
          GIT_NO_LAZY_FETCH: "1",
          GIT_NO_REPLACE_OBJECTS: "1",
          ...extraEnv,
        }),
        encoding: "buffer",
        signal,
        killSignal: "SIGKILL",
        maxBuffer,
      },
      (error, stdout, stderr) => {
        if (!error) {
          accept(stdout);
        } else if (
          args[0] === "rev-parse" &&
          args[1] === "--show-toplevel" &&
          error.code === 128 &&
          /^fatal: (not a git repository|this operation must be run in a work tree)/.test(
            stderr.toString("utf8"),
          )
        ) {
          reject(
            new CaptureError(
              "git-worktree-required",
              "Git was unavailable for this capture. Start a new turn from a Git checkout to capture before and after changes.",
            ),
          );
        } else {
          reject(error);
        }
      },
    );
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(input);
  });
}

export function stripLine(buffer: Buffer): string {
  return buffer.toString("utf8").replace(/\r?\n$/, "");
}

export function nulRecords(buffer: Buffer): string[] {
  const text = buffer.toString("utf8");
  if (!Buffer.from(text).equals(buffer) || (text && !text.endsWith("\0")))
    throw new CaptureError(
      "inventory-encoding",
      "Git paths cannot be represented safely by the app.",
    );
  return text ? text.slice(0, -1).split("\0") : [];
}

interface TrackedFile {
  readonly mode: string;
  readonly oid: string;
  readonly assumeUnchanged: boolean;
}

export interface IndexedBaseline {
  readonly indexHash: string;
  readonly paths: ReadonlySet<string>;
}

const TRACKED = ["ls-files", "--stage", "-v", "-z"];
export async function trackedFiles(root: string, signal: AbortSignal) {
  const output = await git(root, TRACKED, signal);
  const files = new Map<string, TrackedFile>();
  for (const entry of nulRecords(output)) {
    const match = /^([A-Za-z?]) ([0-7]{6}) ([a-f0-9]{40,64}) ([0-3])\t([\s\S]+)$/.exec(entry);
    if (!match)
      throw new CaptureError(
        "inventory-invalid",
        "Git returned an unreadable tracked-file inventory.",
      );
    if (match[1]!.toUpperCase() === "S")
      throw new CaptureError(
        "sparse-checkout",
        "Sparse checkout paths are not yet supported by turn captures.",
      );
    if (match[2] === "160000")
      throw new CaptureError(
        "submodule",
        "Submodule contents are excluded; this turn capture is unavailable.",
      );
    if (match[4] !== "0")
      throw new CaptureError(
        "conflicted-checkout",
        "Resolve Git index conflicts before capturing a complete turn.",
      );
    files.set(match[5]!, {
      mode: match[2]!,
      oid: match[3]!,
      assumeUnchanged: match[1] !== match[1]!.toUpperCase(),
    });
  }
  return { files, output };
}

function unverified(): never {
  throw new CaptureError(
    "index-unverified",
    "Cannot verify a bounded comparison against the original Git index.",
  );
}

// Leave small checkouts on the full raw snapshot path. Size queries read object
// headers without fetching missing objects or applying working-tree filters.
async function exceedsBudget(
  root: string,
  files: ReadonlyMap<string, TrackedFile>,
  limits: CheckpointCaptureLimits,
  signal: AbortSignal,
) {
  if (files.size > limits.maxFiles) return true;
  if (!files.size) return false;
  const input = Buffer.from(Array.from(files.values(), (file) => file.oid + "\n").join(""));
  const sizes = await git(root, ["cat-file", "--batch-check=%(objectsize)"], signal, input);
  let total = 0;
  for (const line of stripLine(sizes).split("\n")) {
    const size = Number(line);
    if (!Number.isSafeInteger(size) || size < 0) unverified();
    total += size;
    if (size > limits.maxFileBytes || total > limits.maxBytes) return true;
  }
  return false;
}

function digest(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

// The opening snapshot contains raw files that cannot be inferred from the
// index, including absence for deletions. At close we also need the original
// index blobs of files which became dirty during this interval.
export async function indexedScope(
  root: string,
  repository: string,
  tracked: Awaited<ReturnType<typeof trackedFiles>>,
  others: ReadonlySet<string>,
  limits: CheckpointCaptureLimits,
  signal: AbortSignal,
  before?: IndexedBaseline,
) {
  const { files, output } = tracked;
  if (
    !before &&
    (!files.size ||
      (files.size + others.size <= limits.maxFiles &&
        !(await exceedsBudget(root, files, limits, signal))))
  )
    return;
  const indexHash = digest(output);
  if (before && before.indexHash !== indexHash) unverified();
  const indexPath = stripLine(
    await git(root, ["rev-parse", "--path-format=absolute", "--git-path", "index"], signal),
  );
  // Run the stat comparison with the app's Git directory and no user config.
  // A racy index refresh must never start a checkout's clean filter.
  const [modified, attributes, autoCRLF, eol] = await Promise.all([
    git(
      root,
      [
        "--git-dir",
        repository,
        "--work-tree",
        root,
        "-c",
        "core.fileMode=true",
        "diff-files",
        "--no-renames",
        "--name-only",
        "-z",
      ],
      signal,
      undefined,
      { GIT_INDEX_FILE: indexPath, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: devNull },
    ),
    git(
      root,
      ["check-attr", "-z", "--stdin", "--all"],
      signal,
      Buffer.from(Array.from(files.keys(), (path) => path + "\0").join("")),
    ),
    git(root, ["config", "--get", "--default", "false", "core.autocrlf"], signal),
    git(root, ["config", "--get", "--default", "native", "core.eol"], signal),
  ]);
  // Git-clean blobs may differ from raw working bytes on converting checkouts.
  if (!/^(false|no|off|0|input)$/i.test(stripLine(autoCRLF)) || /^crlf$/i.test(stripLine(eol)))
    unverified();
  const paths = new Set([...others, ...(before?.paths ?? []), ...nulRecords(modified)]);
  for (const [path, file] of files) {
    if (file.assumeUnchanged) paths.add(path);
    if (file.oid.length !== 40) unverified();
  }
  const attrs = nulRecords(attributes);
  if (attrs.length % 3) unverified();
  for (let i = 0; i < attrs.length; i += 3) {
    if (
      attrs[i + 2] !== "unset" &&
      /^(text|crlf|filter|working-tree-encoding|ident|eol)$/.test(attrs[i + 1]!)
    )
      paths.add(attrs[i]!);
  }
  if (paths.size > limits.maxFiles)
    throw new CaptureError("file-limit", "Too many working files to capture this turn.");
  if (digest(await git(root, TRACKED, signal)) !== indexHash) unverified();
  const originals = new Map<string, TrackedFile>();
  if (before)
    for (const path of paths) {
      const file = files.get(path);
      if (file && !before.paths.has(path)) originals.set(path, file);
    }
  return { baseline: { indexHash, paths }, originals };
}

export async function originalBlobs(
  root: string,
  originals: ReadonlyMap<string, TrackedFile>,
  limits: CheckpointCaptureLimits,
  signal: AbortSignal,
) {
  if (!originals.size) return [];
  if (await exceedsBudget(root, originals, limits, signal))
    throw new CaptureError("byte-limit", "Original files exceed the turn capture limit.");
  const bytes = await git(
    root,
    ["cat-file", "--batch"],
    signal,
    Buffer.from(Array.from(originals.values(), (f) => f.oid + "\n").join("")),
    {},
    limits.maxBytes + 80 * originals.size,
  );
  let offset = 0;
  const blobs = [];
  for (const [path, { mode, oid }] of originals) {
    const end = bytes.indexOf(10, offset);
    if (end < 0) unverified();
    const [id, type, size] = bytes.toString("ascii", offset, end).split(" ");
    const length = Number(size);
    if (id !== oid || type !== "blob" || !Number.isSafeInteger(length) || length < 0) unverified();
    offset = end + 1;
    blobs.push({ path, mode, oid, bytes: bytes.subarray(offset, offset + length) });
    offset += length;
    if (bytes[offset++] !== 10) unverified();
  }
  if (offset !== bytes.length) unverified();
  return blobs;
}
