import type { NewThreadTaskDraftProps } from "./use-new-thread-side-panel";
import { FocusPicker, RefineControls, useDirectionEditor } from "../workbench/direction-editor";
import { sameDirection, type DirectionDraft } from "../../../contracts/project-direction";
import { useEffect, useState, useImperativeHandle } from "react";
import {
  WORKFLOW_ACTIONS,
  type PrepareTaskDraftInput,
  type SuggestionProjectGoal,
} from "../../../contracts/code-suggestion";
import type { StartThreadInput } from "../../../contracts/desktop-state";
import type { PiDesktopApi } from "../../../contracts/ipc";
import { SparkIcon, PencilIcon } from "../../ui/icons";
import { ProjectGoalDialog, suggestionGoalChanges } from "../workbench/project-goal";

export function NewThreadDirection({
  api,
  workspaceId,
  model,
  starting,
  needsModel,
  startError,
  onStart,
  onCreateTask,
  fileActionRef,
  directionDrafts,
  onClearError,
  onAsk,
}: Pick<NewThreadTaskDraftProps, "fileActionRef" | "directionDrafts" | "onCreateTask"> & {
  readonly onAsk?: () => void;
  readonly api: PiDesktopApi;
  readonly workspaceId: string;
  readonly model?: PrepareTaskDraftInput["model"];
  readonly starting: boolean;
  readonly needsModel: boolean;
  readonly startError?: string;
  readonly onClearError: () => void;
  readonly onStart: (
    suggestion: NonNullable<StartThreadInput["suggestion"]>,
    location?: StartThreadInput["location"],
  ) => void;
}) {
  const [direction, setDirection] = useState<SuggestionProjectGoal>();
  const editor = useDirectionEditor();
  const { draft, refining, reset } = editor;
  const [editing, setEditing] = useState<{ preview?: DirectionDraft }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.getSuggestionProjectGoal(workspaceId).then(
      (next) => {
        if (cancelled) return;
        setDirection(next);
        const cached = directionDrafts.get(workspaceId);
        reset(cached?.revision === next.revision ? cached : next);
      },
      (error: unknown) => {
        if (!cancelled) setError(describeError(error));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [api, reload, workspaceId]);

  const busy = saving || starting || refining || editor.voice.active;
  const dirty = direction && !sameDirection(draft, direction);
  useEffect(() => {
    if (!direction) return;
    if (dirty) directionDrafts.set(workspaceId, { ...draft, revision: direction.revision });
    else directionDrafts.delete(workspaceId);
  }, [direction, dirty, draft, directionDrafts, workspaceId]);
  const canStart = Boolean(direction && !busy && !needsModel && editor.ready);

  function save(nextDraft: DirectionDraft, afterSave?: () => void) {
    if (!direction || busy) return;
    setSaving(true);
    setError("");
    api.saveSuggestionProjectGoal({ workspaceId, ...nextDraft, revision: direction.revision }).then(
      (next) => {
        setDirection(next);
        reset(next);
        setSaving(false);
        setEditing(undefined);
        afterSave?.();
        suggestionGoalChanges.dispatchEvent(new Event("change"));
      },
      (error: unknown) => {
        setSaving(false);
        setError(describeError(error));
      },
    );
  }

  function launch(
    intent: (typeof WORKFLOW_ACTIONS)[number]["intent"],
    location?: StartThreadInput["location"],
  ) {
    if (!canStart || !direction || editing) {
      if (needsModel) setError("Choose a model before starting.");
      return;
    }
    if (intent === "create-task") {
      if (dirty) save(draft, () => onCreateTask(location));
      else onCreateTask(location);
    } else onStart({ intent, direction: { ...draft, revision: direction.revision } }, location);
  }
  useImperativeHandle(fileActionRef, () => (source) => {
    if (source.location?.workspaceId === workspaceId) launch(source.intent, source.location);
  });

  return (
    <div className="new-thread__direction">
      {editing && direction && (
        <ProjectGoalDialog
          initial={draft}
          saved={direction}
          preview={editing.preview}
          busy={saving || starting}
          error={error || startError || ""}
          canDiscover={!needsModel}
          needsModel={needsModel}
          onClose={() => {
            setEditing(undefined);
            onClearError();
          }}
          onRefine={(text) => api.refineSuggestionProjectGoal({ workspaceId, text, model })}
          onSave={(value, intent) =>
            intent
              ? onStart({ intent, direction: { ...value, revision: direction.revision } })
              : save(value)
          }
        />
      )}
      {draft.objectives?.length || draft.completed?.length ? (
        <div className="new-thread__summary">
          <button
            className="new-thread__edit"
            type="button"
            aria-label="Edit project direction"
            disabled={busy}
            onClick={() => setEditing({})}
          >
            <span>{draft.text || "Project direction"}</span>
            <PencilIcon />
          </button>
          {Boolean(draft.objectives?.length) && (
            <label className="new-thread__focus">
              <span>Current focus</span>
              <FocusPicker
                draft={draft}
                disabled={busy}
                onChange={(focus) => save({ ...draft, focus })}
              />
            </label>
          )}
        </div>
      ) : (
        <div className="new-thread__entry">
          <textarea
            aria-label="Project direction"
            rows={2}
            value={editor.voice.value("project direction", draft.text)}
            onChange={(event) => editor.edit({ ...draft, text: event.target.value })}
            placeholder="Describe the direction or drop a few ideas here…"
            disabled={!direction || busy}
          />
          <div className="new-thread__direction-heading">
            {editor.directionMic(!direction || busy)}
            {editor.hasContent && (
              <RefineControls
                editor={editor}
                disabled={!direction || busy || needsModel}
                request={(text) => api.refineSuggestionProjectGoal({ workspaceId, text, model })}
                onOrganized={(preview) => setEditing({ preview })}
              />
            )}
            <button
              className="icon-button"
              aria-label="Expand project direction"
              title="Edit direction and objectives"
              type="button"
              disabled={!direction || busy}
              onClick={() => setEditing({})}
            >
              <PencilIcon />
            </button>
          </div>
        </div>
      )}
      {editor.error && (
        <p role="alert" className="settings-warning">
          {editor.error}
        </p>
      )}
      <div className="new-thread__direction-actions">
        {WORKFLOW_ACTIONS.map(({ intent, label }) => (
          <button
            key={intent}
            className={`button button--${intent === "next-step" ? "primary" : "secondary"}`}
            type="button"
            disabled={!canStart}
            title={
              intent === "next-step"
                ? "Find a useful next capability"
                : intent === "maintain"
                  ? "Find something worth improving or fixing"
                  : "Draft a task for Pi"
            }
            onClick={() => launch(intent)}
          >
            {intent === "next-step" && <SparkIcon />}
            {label}
          </button>
        ))}
        {onAsk && (
          <button
            type="button"
            className="button button--ghost new-thread__ask"
            disabled={starting || editor.voice.active}
            onClick={onAsk}
          >
            Ask Pi a question
          </button>
        )}
        {!draft.objectives?.length && !draft.completed?.length && (
          <button
            className="button button--ghost new-thread__direction-save"
            type="button"
            disabled={!direction || !dirty || busy || !editor.ready}
            onClick={() => save(draft)}
          >
            {saving ? "Saving…" : "Save direction"}
          </button>
        )}
      </div>
      {starting && <p role="status">Opening thread…</p>}
      {!editing && (error || startError) && (
        <div className="settings-warning" role="alert">
          {error || startError}
          {(!direction || (error || startError)?.includes("Project direction changed")) && (
            <button
              type="button"
              className="button button--secondary"
              onClick={() => {
                setError("");
                onClearError();
                setDirection(undefined);
                setReload((attempt) => attempt + 1);
              }}
            >
              Reload direction
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function describeError(error: unknown) {
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, "")
    : "Couldn’t load or save the project direction.";
}
