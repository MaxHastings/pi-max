"use strict";

const childProcess = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const BLOCKED_SHELL_ENV_KEYS = new Set([
  "PATH",
  "PWD",
  "OLDPWD",
  "SHLVL",
  "_",
  "TMPDIR",
  "TMP",
  "TEMP",
  "TERM",
  "TERM_PROGRAM",
  "TERM_PROGRAM_VERSION",
  "TERMCAP",
  "TERM_SESSION_ID",
  "SSH_TTY",
  "GPG_TTY",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
  "PS1",
  "PS2",
  "PS3",
  "PS4",
  "PROMPT",
  "RPROMPT",
  "DISABLE_AUTO_UPDATE",
  "ZSH_DISABLE_COMPFIX",
  "SECURITYSESSIONID",
  "Apple_PubSub_Socket_Render",
  "__CF_USER_TEXT_ENCODING",
  "__CFBundleIdentifier",
  "LaunchInstanceID",
  "COMMAND_MODE",
]);

const BLOCKED_SHELL_ENV_PREFIXES = [
  "PI_APP_",
  "ELECTRON_",
  "NODE_",
  "GIT_",
  "VSCODE_",
  "PLAYWRIGHT_",
];

/**
 * Compute the PATH pi-gui should use so npm / Homebrew / npm-global /
 * `~/.local/bin` binaries stay reachable when the app is launched from
 * Finder/Dock (which hands the process a minimal PATH).
 *
 * This is POSIX-only. Windows resolves executables differently and uses a
 * different PATH separator, so on win32 the PATH is returned untouched — this
 * avoids injecting POSIX-style entries (and a literal `undefined/.npm-global/bin`
 * when HOME is unset) into a Windows PATH.
 *
 * `~/.local/bin` is only added when it exists, since many machines never
 * create it.
 *
 * @param {{ platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv, delimiter?: string, exists?: (dir: string) => boolean }} [options]
 * @returns {{ changed: boolean, path: string }}
 */
function augmentPosixPath(options = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const delimiter = options.delimiter ?? path.delimiter;
  const exists = options.exists ?? fs.existsSync;
  const currentPath = env.PATH ?? "";

  if (platform === "win32") {
    return { changed: false, path: currentPath };
  }

  const homeDir = env.HOME;
  const localBin = homeDir ? `${homeDir}/.local/bin` : undefined;
  const extraBinPaths = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    homeDir ? `${homeDir}/.npm-global/bin` : undefined,
    localBin && exists(localBin) ? localBin : undefined,
  ].filter((entry) => Boolean(entry));

  const existing = new Set(currentPath.split(delimiter));
  const missingPaths = extraBinPaths.filter((entry) => !existing.has(entry));
  if (missingPaths.length === 0) {
    return { changed: false, path: currentPath };
  }

  return { changed: true, path: [...missingPaths, currentPath].join(delimiter) };
}

/**
 * Deduplicate and merge an ordered list of PATH strings, preserving first-seen order.
 *
 * @param {readonly (string | undefined)[]} pathStrings
 * @param {string} [delimiter]
 * @returns {string}
 */
function mergePosixPaths(pathStrings, delimiter = path.delimiter) {
  const seen = new Set();
  const merged = [];
  for (const value of pathStrings) {
    if (!value) continue;
    for (const segment of value.split(delimiter)) {
      if (!segment || seen.has(segment)) continue;
      seen.add(segment);
      merged.push(segment);
    }
  }
  return merged.join(delimiter);
}

/**
 * Parse `env -0` output delimited by sentinel markers so noisy shell startup
 * output (MOTD, prompts, plugin notices) is ignored safely.
 *
 * @param {string} stdout
 * @param {string} startMarker
 * @param {string} endMarker
 * @returns {Record<string, string> | undefined}
 */
function parseNullDelimitedEnv(stdout, startMarker, endMarker) {
  const startIndex = stdout.indexOf(startMarker);
  if (startIndex < 0) return undefined;
  const payloadStart = startIndex + startMarker.length;
  const endIndex = stdout.indexOf(endMarker, payloadStart);
  if (endIndex < 0) return undefined;

  const parsed = {};
  for (const entry of stdout.slice(payloadStart, endIndex).split("\0")) {
    if (!entry) continue;
    const eq = entry.indexOf("=");
    if (eq <= 0) continue;
    parsed[entry.slice(0, eq)] = entry.slice(eq + 1);
  }
  return parsed;
}

function isBlockedShellEnvKey(key) {
  if (BLOCKED_SHELL_ENV_KEYS.has(key)) return true;
  return BLOCKED_SHELL_ENV_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function resolveUserShellPath(platform, env, exists) {
  const candidates = [
    env.SHELL,
    platform === "darwin" ? "/bin/zsh" : undefined,
    "/bin/bash",
    "/bin/sh",
  ];
  for (const candidate of candidates) {
    if (candidate && candidate.startsWith("/") && exists(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function supportsInteractiveLoginProbe(shellPath) {
  const base = path.posix.basename(shellPath);
  return base !== "sh" && base !== "dash" && base !== "ash";
}

/**
 * Resolve the user's real POSIX login-shell environment (PATH and missing
 * toolchain variables such as CARGO_HOME, GOPATH, ANDROID_HOME, etc.) once at
 * desktop startup so agent commands run in the same environment as the user's
 * terminal even when launched from Finder/Dock.
 *
 * Falls back cleanly to `augmentPosixPath()` if probing fails or times out.
 *
 * @param {{
 *   platform?: NodeJS.Platform,
 *   env?: NodeJS.ProcessEnv,
 *   delimiter?: string,
 *   exists?: (dir: string) => boolean,
 *   shell?: string,
 *   timeoutMs?: number,
 *   spawnSync?: typeof childProcess.spawnSync,
 * }} [options]
 * @returns {{ changed: boolean, path: string, env: Record<string, string>, source: "login-shell" | "fallback" | "skipped" }}
 */
function resolvePosixShellEnvironment(options = {}) {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const delimiter = options.delimiter ?? path.delimiter;
  const exists = options.exists ?? fs.existsSync;
  const timeoutMs = options.timeoutMs ?? 3000;
  const spawnSync = options.spawnSync ?? childProcess.spawnSync;
  const currentPath = env.PATH ?? "";

  if (platform === "win32") {
    return { changed: false, path: currentPath, env: {}, source: "skipped" };
  }

  const fallback = augmentPosixPath({ platform, env, delimiter, exists });
  const shellPath =
    options.shell && options.shell.startsWith("/") && exists(options.shell)
      ? options.shell
      : resolveUserShellPath(platform, env, exists);

  let shellVars;
  if (shellPath) {
    const token = crypto.randomBytes(8).toString("hex");
    const startMarker = `__PI_SHELL_ENV_START_${token}__`;
    const endMarker = `__PI_SHELL_ENV_END_${token}__`;
    const command = `printf '%s' '${startMarker}'; env -0; printf '%s' '${endMarker}'`;
    const flagSets = supportsInteractiveLoginProbe(shellPath) ? [["-ilc"], ["-lc"]] : [["-lc"]];
    const probeEnv = {
      ...env,
      DISABLE_AUTO_UPDATE: "true",
      ZSH_DISABLE_COMPFIX: "true",
    };

    for (const flags of flagSets) {
      const result = spawnSync(shellPath, [...flags, command], {
        env: probeEnv,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: timeoutMs,
        killSignal: "SIGKILL",
        maxBuffer: 4 * 1024 * 1024,
      });
      if (result && !result.error && result.status === 0 && typeof result.stdout === "string") {
        const parsed = parseNullDelimitedEnv(result.stdout, startMarker, endMarker);
        if (parsed && Object.keys(parsed).length > 0) {
          shellVars = parsed;
          break;
        }
      }
    }
  }

  if (!shellVars) {
    return {
      changed: fallback.changed,
      path: fallback.path,
      env: {},
      source: "fallback",
    };
  }

  const mergedPath = mergePosixPaths([shellVars.PATH, currentPath, fallback.path], delimiter);
  const addedEnv = {};
  for (const [key, value] of Object.entries(shellVars)) {
    if (isBlockedShellEnvKey(key)) continue;
    if (env[key] !== undefined && env[key] !== "") continue;
    addedEnv[key] = value;
  }

  return {
    changed: mergedPath !== currentPath,
    path: mergedPath,
    env: addedEnv,
    source: "login-shell",
  };
}

module.exports = {
  augmentPosixPath,
  mergePosixPaths,
  parseNullDelimitedEnv,
  resolvePosixShellEnvironment,
};
