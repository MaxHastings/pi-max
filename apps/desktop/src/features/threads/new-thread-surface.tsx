import type { WorkspaceRecord } from "../../../contracts/desktop-state";
import type { PiDesktopApi } from "../../../contracts/ipc";
import type { SettingsSection } from "../settings/settings-view";
import type { useNewThreadController } from "./hooks/use-new-thread-controller";
import { NewThreadView } from "./new-thread-view";
import type { NewThreadTaskDraftProps } from "./use-new-thread-side-panel";

/**
 * The New thread canvas: direction, task draft and composer, or the empty
 * workspace state. Kept out of App so the shell only routes surfaces.
 */
export function NewThreadSurface({
  api,
  controller,
  workspaces,
  taskDraftProps,
  openSettings,
}: {
  readonly api: PiDesktopApi;
  readonly controller: ReturnType<typeof useNewThreadController>;
  readonly workspaces: readonly WorkspaceRecord[];
  readonly taskDraftProps: NewThreadTaskDraftProps;
  readonly openSettings: (workspaceId?: string, section?: SettingsSection) => void;
}) {
  if (workspaces.length === 0) {
    return (
      <section className="canvas canvas--empty">
        <div className="empty-panel">
          <div className="session-header__eyebrow">Workspace</div>
          <h1>Open a folder to start</h1>
          <p>Add a project folder before creating a new thread.</p>
        </div>
      </section>
    );
  }

  return (
    <NewThreadView
      api={api}
      startingSuggestion={controller.startingSuggestion}
      suggestionError={controller.suggestionError}
      onStartSuggestion={(suggestion, location) => controller.startThread({ suggestion, location })}
      {...taskDraftProps}
      onStartTask={(text) =>
        controller.startDirectTask(text, taskDraftProps.taskDraft?.source?.location)
      }
      onClearError={() => controller.setSuggestionError(undefined)}
      workspaces={workspaces}
      selectedWorkspaceId={controller.rootWorkspaceId || workspaces[0]?.id || ""}
      runtime={controller.runtime}
      environment={controller.environment}
      prompt={controller.prompt}
      attachments={controller.attachments}
      lastError={controller.composerError}
      provider={controller.resolvedProvider}
      modelId={controller.resolvedModelId}
      thinkingLevel={controller.resolvedThinkingLevel}
      modelOnboarding={controller.modelOnboarding}
      composerRef={controller.composerRef}
      activeSlashCommand={controller.slashMenu.activeSlashFlow?.command}
      activeSlashCommandMeta={controller.slashMenu.activeSlashFlow?.command?.description}
      slashSections={controller.slashMenu.slashSections}
      slashOptions={controller.slashMenu.slashOptions}
      selectedSlashCommand={
        controller.slashMenu.activeSlashOptionCommand ?? controller.slashMenu.selectedSlashCommand
      }
      selectedSlashOption={controller.slashMenu.selectedSlashOption}
      showSlashMenu={controller.slashMenu.showSlashMenu}
      showSlashOptionMenu={controller.slashMenu.showSlashOptionMenu}
      slashOptionEmptyState={controller.slashMenu.slashOptionEmptyState}
      showMentionMenu={controller.mentionMenu.showMentionMenu}
      mentionOptions={controller.mentionMenu.mentionOptions}
      selectedMentionIndex={controller.mentionMenu.selectedIndex}
      onChangePrompt={controller.setPrompt}
      onSelectEnvironment={controller.setEnvironment}
      onSelectWorkspace={controller.selectWorkspace}
      onSetModel={(provider, modelId) => {
        controller.setProvider(provider);
        controller.setModelId(modelId);
      }}
      onSetThinking={controller.setThinkingLevel}
      extensionFlags={controller.extensionFlags}
      onSetExtensionFlag={controller.setExtensionFlag}
      onOpenModelSettings={(section) => openSettings(controller.workspace?.id, section)}
      onComposerKeyDown={controller.handleComposerKeyDown}
      onComposerPaste={controller.handleComposerPaste}
      onComposerDrop={controller.handleComposerDrop}
      onClearSlashCommand={controller.slashMenu.resetSlashUi}
      onSelectSlashCommand={(command) => {
        controller.slashMenu.applySlashCommandSelection(command, "click");
      }}
      onSelectSlashOption={(option) => {
        controller.slashMenu.applySlashOptionSelection(option);
      }}
      onSelectMention={controller.mentionMenu.insertMention}
      onEnableMentionExtension={controller.mentionMenu.enableMentionExtension}
      onAddAttachments={controller.addAttachments}
      onRemoveAttachment={controller.removeAttachment}
      onSubmit={() => controller.startThread()}
      onSubmitDictation={(prompt) => controller.startThread({ prompt })}
    />
  );
}
