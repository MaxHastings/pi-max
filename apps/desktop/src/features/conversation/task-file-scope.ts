/**
 * The task draft's typed file list. Paths are project-relative and entered one per
 * line, so a pasted list works as well as typing one path at a time. Names are kept exactly as
 * written; the driver checks each one against the folder before the task runs.
 */
export function taskFileEntries(input: string): readonly string[] {
  const paths: string[] = [];
  for (const entry of input.split(/[\n\r]+/)) {
    const path = entry.trim();
    if (path && !paths.includes(path)) paths.push(path);
  }
  return paths;
}

/** How the draft states the grant the person just made. */
export function taskFileScopeLabel(files: readonly string[]): string {
  if (files.length === 0)
    return "Workspace access may include shell commands. Enter files to restrict access.";
  const granted = files.length === 1 ? "this file" : `these ${files.length} files`;
  return `Read and edit only ${granted}. No shell or other tools.`;
}
