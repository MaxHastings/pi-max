import type { PiDesktopApi } from "../../../contracts/ipc";
import type { ProjectSuggestionSource } from "../../../contracts/code-suggestion";
import type { WorkspaceRecord, WorktreeRecord } from "../../../contracts/desktop-state";
import { FileWorkbench } from "./file-workbench";
import { Workbench } from "./workbench";
import type { useWorkbench } from "./use-workbench";

export function NewThreadSidePanel({
  api,
  workbench,
  workspace,
  worktree,
  onFileAction,
  onTogglePanel,
  platform,
  tabHintsVisible,
  onResize,
}: {
  readonly api: PiDesktopApi;
  readonly workbench: ReturnType<typeof useWorkbench>;
  readonly workspace: WorkspaceRecord;
  readonly worktree: WorktreeRecord | undefined;
  readonly onFileAction: (source: ProjectSuggestionSource) => void;
  readonly onTogglePanel: () => void;
  readonly platform: NodeJS.Platform;
  readonly tabHintsVisible: boolean;
  readonly onResize: (width: number) => void;
}) {
  return (
    <Workbench
      view={workbench.view}
      platform={platform}
      tabHintsVisible={tabHintsVisible}
      onResize={onResize}
      onTogglePanel={onTogglePanel}
      onOpenTool={workbench.openTool}
      onActivateTool={workbench.activateTool}
      onCloseTool={onTogglePanel}
    >
      <FileWorkbench
        key={workspace.id}
        api={api}
        onTabsChange={workbench.setFiles}
        onSuggest={onFileAction}
        sessionStatus="idle"
        tabs={workbench.view.files.tabs}
        worktree={worktree}
        workspace={workspace}
      />
    </Workbench>
  );
}
