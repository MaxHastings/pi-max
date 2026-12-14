import { suggestionGoalChanges } from "./project-goal";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type Dispatch,
  type SetStateAction,
} from "react";
import type {
  SessionRecord,
  WorkspaceRecord,
  WorktreeRecord,
} from "../../../contracts/desktop-state";
import type { ProjectSuggestionSource } from "../../../contracts/code-suggestion";
import type { PiDesktopApi } from "../../../contracts/ipc";
import { PaneResizeHandle, type PaneWidthBounds } from "../../ui/pane-resize-handle";
import { usePersistedPaneWidth } from "../../ui/use-persisted-pane-width";
import { FileEditorPane } from "./file-editor-pane";
import { FileExplorer, type FileExplorerHandle } from "./file-explorer";
import {
  activateFile,
  closeFile,
  openFile,
  openFileAtLine,
  type FileWorkbenchTabs,
} from "./file-workbench-state";

const FILE_EXPLORER_WIDTH_RANGE = { min: 140, max: 260 } as const;

function fileExplorerBounds(_pane: HTMLElement, split: HTMLElement): PaneWidthBounds {
  const max = Math.floor(Math.min(FILE_EXPLORER_WIDTH_RANGE.max, split.clientWidth * 0.5));
  return { min: FILE_EXPLORER_WIDTH_RANGE.min, max };
}

interface FileWorkbenchProps {
  readonly api: PiDesktopApi;
  readonly workspace: WorkspaceRecord;
  readonly worktree: WorktreeRecord | undefined;
  readonly sessionStatus: SessionRecord["status"];
  readonly tabs: FileWorkbenchTabs;
  readonly onSuggest: (source: ProjectSuggestionSource) => void;
  readonly onTabsChange: Dispatch<SetStateAction<FileWorkbenchTabs>>;
}

export function FileWorkbench({
  api,
  workspace,
  worktree,
  sessionStatus,
  tabs,
  onSuggest,
  onTabsChange,
}: FileWorkbenchProps) {
  const [files, setFiles] = useState<readonly string[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  const explorerRef = useRef<FileExplorerHandle>(null);
  const [explorerWidth, setExplorerWidth] = usePersistedPaneWidth(
    "pi-gui.file-explorer-width",
    FILE_EXPLORER_WIDTH_RANGE,
  );
  const explorerWidthStyle: (CSSProperties & { "--file-explorer-width": string }) | undefined =
    explorerWidth === undefined ? undefined : { "--file-explorer-width": `${explorerWidth}px` };
  const loadLineCounts = useCallback(
    (paths: readonly string[]) => api.getWorkspaceFileLineCounts(workspace.id, paths),
    [api, workspace.id],
  );

  const refresh = useCallback(
    (options: { readonly force?: boolean } = {}) => {
      const requestId = ++requestIdRef.current;
      setLoading(true);
      setListError(null);
      void api
        .listWorkspaceFiles(workspace.id, { force: options.force ?? false })
        .then((listed) => {
          if (requestIdRef.current !== requestId) {
            return;
          }
          setFiles(listed);
        })
        .catch((error: unknown) => {
          if (requestIdRef.current !== requestId) {
            return;
          }
          console.error("[renderer] listWorkspaceFiles failed", error);
          setListError("Couldn't load files");
        })
        .finally(() => {
          if (requestIdRef.current !== requestId) {
            return;
          }
          setLoading(false);
        });
    },
    [api, workspace.id],
  );

  useEffect(() => {
    const reload = () => refresh({ force: true });
    suggestionGoalChanges.addEventListener("change", reload);
    return () => suggestionGoalChanges.removeEventListener("change", reload);
  }, [refresh]);

  const prevStatusRef = useRef(sessionStatus);
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = sessionStatus;
    if (prev === "running" && sessionStatus !== "running") {
      refresh({ force: true });
    }
  }, [refresh, sessionStatus]);

  useEffect(() => {
    setFiles(null);
    setListError(null);
    refresh();
    return () => {
      requestIdRef.current += 1;
    };
  }, [refresh]);

  return (
    <section
      className="side-panel file-workbench file-workbench--split"
      data-testid="file-workbench"
      style={explorerWidthStyle}
    >
      <FileEditorPane
        key={workspace.id}
        api={api}
        tabs={tabs}
        worktree={worktree}
        workspace={workspace}
        onSuggest={(source, intent) => {
          onTabsChange((current) =>
            openFileAtLine(current, source.path, source.line, source.endLine),
          );
          const file = { ...source, workspaceId: workspace.id };
          onSuggest({ kind: "project", intent, location: { ...file, kind: "code" } });
        }}
        onActivate={(path) => onTabsChange((current) => activateFile(current, path))}
        onClose={(path) => onTabsChange((current) => closeFile(current, path))}
        onOpenReference={({ path, line }) =>
          onTabsChange((current) => openFileAtLine(current, path, line))
        }
        onRevealDirectory={(path) => explorerRef.current?.revealDirectory(path)}
      />
      <FileExplorer
        ref={explorerRef}
        error={listError}
        files={files}
        loading={loading}
        loadLineCounts={loadLineCounts}
        selectedPath={tabs.active}
        onSuggest={(path, kind, intent) =>
          onSuggest({
            kind: "project",
            intent,
            location: { kind, path, workspaceId: workspace.id },
          })
        }
        onRefresh={() => refresh({ force: true })}
        onSelect={(path) => onTabsChange((current) => openFile(current, path))}
      >
        <PaneResizeHandle
          className="file-explorer__resize-handle"
          label="File explorer width"
          controls="file-explorer"
          edge="left"
          bounds={fileExplorerBounds}
          onResize={setExplorerWidth}
          onReset={() => setExplorerWidth(undefined)}
        />
      </FileExplorer>
    </section>
  );
}
