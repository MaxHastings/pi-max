export interface FileTreeNode {
  readonly name: string;
  readonly path: string;
  readonly kind: "directory" | "file";
  readonly children: readonly FileTreeNode[];
}

interface MutableFileTreeNode {
  readonly name: string;
  readonly path: string;
  readonly kind: "directory" | "file";
  readonly children: MutableFileTreeNode[];
  readonly childrenByKey: Map<string, MutableFileTreeNode>;
}

// A real filename ending in ":42" takes precedence over a pasted compiler location.
export function filterWorkspaceFiles(files: readonly string[], query: string): readonly string[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return files;
  const terms = needle.split(/\s+/);
  const matches = matchTerms(files, terms);
  if (matches.length) return matches;

  const pathTerms = terms.map((term) => term.replace(/:\d+(?::\d+)?$/, "") || term);
  return pathTerms.some((term, index) => term !== terms[index])
    ? matchTerms(files, pathTerms)
    : matches;
}

function matchTerms(files: readonly string[], terms: readonly string[]): readonly string[] {
  return files.filter((filePath) => {
    const haystack = filePath.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

// Review and search need the complete tree. Files can omit the children of closed folders.
export function buildFileTree(
  files: readonly string[],
  expanded?: ReadonlySet<string>,
): readonly FileTreeNode[] {
  const root: MutableFileTreeNode = {
    name: "",
    path: "",
    kind: "directory",
    children: [],
    childrenByKey: new Map(),
  };
  // Adjacent paths often share a closed folder. Include the slash so "lib/" never hides "library/".
  let collapsedPrefix = "";
  for (const filePath of files) {
    if (collapsedPrefix && filePath.startsWith(collapsedPrefix)) continue;
    const parts = filePath.split("/").filter(Boolean);
    let cursor = root;
    let nodePath = "";
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index]!;
      const isFile = index === parts.length - 1;
      nodePath = nodePath ? `${nodePath}/${part}` : part;
      const kind = isFile ? "file" : "directory";
      const childKey = `${kind}:${part}`;
      let next = cursor.childrenByKey.get(childKey);
      if (!next) {
        next = {
          name: part,
          path: nodePath,
          kind,
          children: [],
          childrenByKey: new Map(),
        };
        cursor.children.push(next);
        cursor.childrenByKey.set(childKey, next);
      }
      if (!isFile) {
        if (expanded && !expanded.has(nodePath)) {
          collapsedPrefix = `${nodePath}/`;
          break;
        }
        cursor = next;
      }
    }
  }
  return sortTree(root.children);
}

function sortTree(nodes: readonly MutableFileTreeNode[]): readonly FileTreeNode[] {
  return [...nodes]
    .sort((left, right) => {
      if (left.kind !== right.kind) {
        return left.kind === "directory" ? -1 : 1;
      }
      return left.name.localeCompare(right.name);
    })
    .map((node) => ({
      name: node.name,
      path: node.path,
      kind: node.kind,
      children: sortTree(node.children),
    }));
}
