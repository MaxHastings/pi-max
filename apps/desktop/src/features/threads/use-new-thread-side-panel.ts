import { useRef, type RefObject, useCallback, useMemo, useState } from "react";
import type { PiDesktopApi } from "../../../contracts/ipc";
import type {
  SuggestionProjectGoal,
  SuggestionLocation,
  PrepareTaskDraftInput,
  ProjectSuggestionSource,
} from "../../../contracts/code-suggestion";
import type { WorkspaceRecord } from "../../../contracts/desktop-state";
import { NEW_THREAD_WORKBENCH_SESSION_ID } from "../../../contracts/workbench";
import { useWorkbench } from "../workbench/use-workbench";

export interface NewThreadTaskDraftProps {
  readonly taskDraft?: PrepareTaskDraftInput;
  readonly onCreateTask: (location?: SuggestionLocation) => void;
  readonly fileActionRef: RefObject<((source: ProjectSuggestionSource) => void) | null>;
  readonly directionDrafts: Map<string, SuggestionProjectGoal>;
  readonly onCloseTaskDraft: () => void;
}

interface UseNewThreadSidePanelOptions {
  readonly api: PiDesktopApi | undefined;
  readonly activeView: string | undefined;
  readonly workspace: WorkspaceRecord | undefined;
  /** The open thread's workbench; the draft panel replaces it only on New thread. */
  readonly threadWorkbench: ReturnType<typeof useWorkbench>;
  readonly threadTarget: { readonly workspaceId: string; readonly sessionId: string } | null;
  readonly provider: string | undefined;
  readonly modelId: string | undefined;
}

/**
 * Owns the New thread draft side panel: a workbench-shaped file explorer that is
 * never a real thread, so its layout stays in memory and its file actions start
 * from the surface instead of requiring a thread first.
 */
export function useNewThreadSidePanel(options: UseNewThreadSidePanelOptions) {
  const { api, activeView, workspace, threadWorkbench, threadTarget, provider, modelId } = options;
  const active = activeView === "new-thread";
  const newThreadWorkspace = active ? workspace : undefined;
  const target = useMemo(
    () =>
      newThreadWorkspace
        ? { workspaceId: newThreadWorkspace.id, sessionId: NEW_THREAD_WORKBENCH_SESSION_ID }
        : null,
    [newThreadWorkspace?.id],
  );
  const workbench = useWorkbench({ api, target });
  const panelWorkbench = active ? workbench : threadWorkbench;

  const [taskDraft, setTaskDraft] = useState<PrepareTaskDraftInput>();
  const taskDraftForSurface =
    taskDraft?.workspaceId === newThreadWorkspace?.id ? taskDraft : undefined;

  const openTaskDraft = useCallback(
    (entry: WorkspaceRecord, location?: SuggestionLocation) => {
      setTaskDraft({
        workspaceId: entry.id,
        ...(location ? { source: { location } } : {}),
        ...(provider && modelId ? { model: { provider, modelId } } : {}),
      });
    },
    [provider, modelId],
  );

  const fileActionRef = useRef<((source: ProjectSuggestionSource) => void) | null>(null);
  const [directionDrafts] = useState(() => new Map<string, SuggestionProjectGoal>());
  const handleFileAction = (source: ProjectSuggestionSource) => {
    if (!taskDraftForSurface) fileActionRef.current?.(source);
  };
  const taskDraftProps: NewThreadTaskDraftProps = {
    directionDrafts,
    fileActionRef,
    taskDraft: taskDraftForSurface,
    onCreateTask: (location) => {
      if (newThreadWorkspace) openTaskDraft(newThreadWorkspace, location);
    },
    onCloseTaskDraft: () => setTaskDraft(undefined),
  };

  const sidePanelAvailable = (activeView === "threads" && Boolean(threadTarget)) || Boolean(target);
  const sidePanelVisible = sidePanelAvailable && panelWorkbench.view.visibility === "visible";
  const selectedToolId =
    panelWorkbench.view.selection.kind === "tool" ? panelWorkbench.view.selection.toolId : null;

  return {
    workspace: newThreadWorkspace,
    workbench,
    taskDraftProps,
    handleFileAction,
    sidePanelAvailable,
    sidePanelVisible,
    selectedToolId,
  };
}
