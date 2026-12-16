import type { spawnSync } from "node:child_process";

export interface AugmentPosixPathOptions {
  readonly platform?: NodeJS.Platform;
  readonly env?: NodeJS.ProcessEnv;
  readonly delimiter?: string;
  readonly exists?: (dir: string) => boolean;
}

export interface AugmentPosixPathResult {
  readonly changed: boolean;
  readonly path: string;
}

export interface ResolvePosixShellEnvironmentOptions extends AugmentPosixPathOptions {
  readonly shell?: string;
  readonly timeoutMs?: number;
  readonly spawnSync?: typeof spawnSync;
}

export interface ResolvePosixShellEnvironmentResult {
  readonly changed: boolean;
  readonly path: string;
  readonly env: Readonly<Record<string, string>>;
  readonly source: "login-shell" | "fallback" | "skipped";
}

export function augmentPosixPath(options?: AugmentPosixPathOptions): AugmentPosixPathResult;

export function mergePosixPaths(
  pathStrings: readonly (string | undefined)[],
  delimiter?: string,
): string;

export function parseNullDelimitedEnv(
  stdout: string,
  startMarker: string,
  endMarker: string,
): Record<string, string> | undefined;

export function resolvePosixShellEnvironment(
  options?: ResolvePosixShellEnvironmentOptions,
): ResolvePosixShellEnvironmentResult;
