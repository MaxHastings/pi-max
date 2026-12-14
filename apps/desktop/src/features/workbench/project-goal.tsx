import { useEffect, useId, useRef, useState } from "react";
import type {
  DiscoveryIntent,
  ProjectSuggestionSource,
  SuggestionProjectGoal,
} from "../../../contracts/code-suggestion";
import type { PiDesktopApi } from "../../../contracts/ipc";
import {
  readDirection,
  sameDirection,
  type DirectionDraft,
} from "../../../contracts/project-direction";
import { ChevronDownIcon, PencilIcon } from "../../ui/icons";
import { Modal } from "../../ui/modal";
import { FocusPicker, Objectives, RefineControls, useDirectionEditor } from "./direction-editor";

export const suggestionGoalChanges = new EventTarget();
const GOAL_COLLAPSED = "pi-gui:goal-collapsed";

interface GoalRowProps {
  readonly api: PiDesktopApi;
  readonly workspaceId: string;
  readonly onSuggest?: (source: ProjectSuggestionSource) => void;
}

export function GoalRow(props: GoalRowProps) {
  return <WorkspaceGoalRow key={props.workspaceId} {...props} />;
}

function WorkspaceGoalRow({ api, workspaceId, onSuggest }: GoalRowProps) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(GOAL_COLLAPSED) === "true";
    } catch {
      return false;
    }
  });
  const [goal, setGoal] = useState<SuggestionProjectGoal>();
  const [editing, setEditing] = useState<SuggestionProjectGoal>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    function refresh() {
      api.getSuggestionProjectGoal(workspaceId).then(
        (value) => {
          if (current) setGoal(value);
        },
        () => {},
      );
    }
    refresh();
    suggestionGoalChanges.addEventListener("change", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      current = false;
      suggestionGoalChanges.removeEventListener("change", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [api, workspaceId]);

  function openEditor() {
    setBusy(true);
    setError("");
    api.getSuggestionProjectGoal(workspaceId).then(
      (value) => {
        setGoal(value);
        setEditing(value);
        setBusy(false);
      },
      () => {
        setError("Couldn’t read the project direction.");
        setBusy(false);
      },
    );
  }

  function save(draft: DirectionDraft, intent?: DiscoveryIntent) {
    const base = editing ?? goal;
    if (!base || busy) return;
    setBusy(true);
    setError("");
    api
      .saveSuggestionProjectGoal({ workspaceId, ...readDirection(draft), revision: base.revision })
      .then(
        (next) => {
          setBusy(false);
          setGoal(next);
          setEditing(undefined);
          suggestionGoalChanges.dispatchEvent(new Event("change"));
          if (intent) onSuggest?.({ kind: "project", intent });
        },
        (failure: unknown) => {
          setBusy(false);
          setError(
            failure instanceof Error
              ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, "")
              : "Couldn’t save the project direction.",
          );
        },
      );
  }
  function toggle() {
    setCollapsed(!collapsed);
    try {
      localStorage.setItem(GOAL_COLLAPSED, String(!collapsed));
    } catch {
      // The row still works when storage is unavailable.
    }
  }
  const summary = goal?.text || (goal?.objectives?.length ? "Project objectives" : "");
  return (
    <div className="thread-goal" data-collapsed={collapsed || undefined}>
      <button
        className="thread-goal__edit"
        type="button"
        disabled={busy}
        aria-label={summary ? "Edit project direction" : "Set project direction"}
        title={summary || "Set a direction for Build and Maintain"}
        onClick={openEditor}
      >
        <strong>Direction</strong>
        {!collapsed && <span className="thread-goal__text">{summary || "Set a direction"}</span>}
        <PencilIcon />
      </button>
      {goal && !collapsed && (
        <FocusPicker draft={goal} disabled={busy} onChange={(focus) => save({ ...goal, focus })} />
      )}
      <button
        className="icon-button thread-goal__toggle"
        type="button"
        aria-label={collapsed ? "Expand direction" : "Collapse direction"}
        aria-expanded={!collapsed}
        onClick={toggle}
      >
        <ChevronDownIcon />
      </button>
      {editing ? (
        <ProjectGoalDialog
          inThread
          initial={editing}
          busy={busy}
          error={error}
          onClose={() => {
            setEditing(undefined);
            setError("");
          }}
          onRefine={(text) => api.refineSuggestionProjectGoal({ workspaceId, text })}
          canDiscover={Boolean(onSuggest)}
          onSave={save}
        />
      ) : (
        error && <span role="alert">{error}</span>
      )}
    </div>
  );
}

export function ProjectGoalDialog({
  preview,
  inThread = false,
  needsModel = false,
  initial,
  saved = initial,
  busy,
  error,
  canDiscover,
  onClose,
  onRefine,
  onSave,
}: {
  initial: DirectionDraft;
  saved?: DirectionDraft;
  preview?: DirectionDraft;
  inThread?: boolean;
  needsModel?: boolean;
  busy: boolean;
  error: string;
  canDiscover: boolean;
  onClose: () => void;
  onRefine: (text: string) => Promise<string>;
  onSave: (draft: DirectionDraft, intent?: DiscoveryIntent) => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const editor = useDirectionEditor(initial, preview);
  const { draft, refining, organized } = editor;
  const disabled = busy || refining || editor.voice.active;
  const canSave = editor.ready && !sameDirection(saved, draft);
  useEffect(() => {
    input.current?.focus();
  }, []);
  return (
    <Modal
      className="project-goal-dialog"
      describedBy={descriptionId}
      labelledBy={titleId}
      onDismiss={busy ? undefined : onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave && !disabled) onSave(draft);
      }}
      size="large"
    >
      <header className="project-goal-dialog__header">
        <div className="project-goal-dialog__heading">
          <h2 className="extension-dialog__title" id={titleId}>
            Project direction
          </h2>
          <div className="project-goal-dialog__controls project-goal-dialog__refinement">
            {editor.directionMic(disabled)}
            {!organized && (
              <RefineControls
                editor={editor}
                disabled={disabled}
                needsModel={needsModel}
                request={onRefine}
              />
            )}
          </div>
        </div>
        <p className="extension-dialog__body" id={descriptionId}>
          {needsModel
            ? "Choose a model on New thread to refine. You can still type and save your own ideas."
            : organized
              ? "Refine new thoughts into objectives or add one in your own words."
              : "Write freely. Refine separates distinct ideas into objectives you can focus on."}
          {inThread && canDiscover && " Saving alone keeps the current suggestion."}
        </p>
      </header>
      <div className="direction-body" data-organized={organized}>
        <textarea
          aria-label="Project direction"
          className="extension-dialog__editor project-goal-dialog__input"
          placeholder="What should this project become?"
          value={editor.voice.value("project direction", draft.text)}
          disabled={busy}
          readOnly={refining || editor.voice.active}
          onChange={(event) => editor.edit({ ...draft, text: event.target.value })}
          ref={input}
        />
        <Objectives
          editor={editor}
          disabled={disabled}
          request={onRefine}
          needsModel={needsModel}
        />
      </div>
      {!editor.valid && (
        <p className="extension-dialog__body" role="status">
          Fill in the empty objective or remove it with ×.
        </p>
      )}
      {(editor.error || error) && (
        <p className="settings-warning" role="alert">
          {editor.error || error}
        </p>
      )}
      <div className="extension-dialog__actions">
        {canDiscover && canSave && editor.hasContent && (
          <div className="project-goal-dialog__controls">
            <button
              className="button"
              type="button"
              disabled={disabled}
              onClick={() => onSave(draft, "next-step")}
            >
              Save &amp; Build
            </button>
            <button
              className="button"
              type="button"
              disabled={disabled}
              onClick={() => onSave(draft, "maintain")}
            >
              Save &amp; Maintain
            </button>
          </div>
        )}
        <div className="project-goal-dialog__controls project-goal-dialog__save">
          <button className="button" type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button className="button button--primary" type="submit" disabled={disabled || !canSave}>
            Save direction
          </button>
        </div>
      </div>
    </Modal>
  );
}
