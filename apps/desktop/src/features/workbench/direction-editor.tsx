import { useId, useState } from "react";
import {
  mergeRefinement,
  sameDirection,
  readDirection,
  refinementInput,
  type DirectionDraft,
} from "../../../contracts/project-direction";
import { CloseIcon, PlusIcon, SparkIcon } from "../../ui/icons";

export function useDirectionEditor(
  initial: DirectionDraft = { text: "" },
  preview?: DirectionDraft,
) {
  const [draft, setDraft] = useState<DirectionDraft>(() => readDirection(preview ?? initial));
  const [thoughts, setThoughts] = useState("");
  const [previous, setPrevious] = useState<{ draft: DirectionDraft; thoughts: string } | undefined>(
    preview ? { draft: readDirection(initial), thoughts: "" } : undefined,
  );
  const [refining, setRefining] = useState(false);
  const [error, setError] = useState("");

  function reset(next: DirectionDraft) {
    setDraft(readDirection(next));
    setThoughts("");
    setPrevious(undefined);
    setError("");
  }
  function edit(next: DirectionDraft) {
    setDraft(next);
    setPrevious(undefined);
    setError("");
  }
  function refine(
    request: (text: string) => Promise<string>,
    onOrganized?: (next: DirectionDraft) => void,
  ) {
    setRefining(true);
    setError("");
    request(refinementInput(draft, thoughts))
      .then((reply) => {
        setRefining(false);
        const next = mergeRefinement(draft, reply);
        if (sameDirection(next, draft)) {
          if (thoughts.trim())
            setError("Pi returned the same direction. Your thoughts are still here.");
          return;
        }
        if (onOrganized && next.objectives?.length) {
          onOrganized(next);
          return;
        }
        setPrevious({ draft, thoughts });
        setDraft(next);
        setThoughts("");
      })
      .catch((failure: unknown) => {
        setRefining(false);
        setError(
          failure instanceof Error
            ? failure.message.replace(/^Error invoking remote method '[^']+': Error: /, "")
            : "Couldn’t refine the project direction.",
        );
      });
  }
  function remove(index: number) {
    const focus = draft.focus;
    setPrevious({ draft, thoughts });
    setDraft({
      ...draft,
      objectives:
        draft.objectives?.length === 1
          ? undefined
          : draft.objectives?.filter((_, i) => i !== index),
      focus: focus === undefined || focus === index ? undefined : focus > index ? focus - 1 : focus,
    });
  }
  function undo() {
    if (!previous) return;
    edit(previous.draft);
    setThoughts(previous.thoughts);
  }
  const valid = !draft.objectives?.some((item) => !item.trim());
  return {
    draft,
    edit,
    reset,
    refine,
    refining,
    error,
    remove,
    selectFocus: (focus?: number) => setDraft({ ...draft, focus }),
    previous,
    undo,
    thoughts,
    setThoughts,
    valid,
    ready: valid && !thoughts.trim(),
    hasContent: Boolean(draft.text.trim() || draft.objectives?.length),
  };
}

type Editor = ReturnType<typeof useDirectionEditor>;

export function RefineControls({
  editor,
  disabled,
  request,
  onOrganized,
}: {
  editor: Editor;
  disabled: boolean;
  request: (text: string) => Promise<string>;
  onOrganized?: (next: DirectionDraft) => void;
}) {
  return (
    <>
      {editor.previous && (
        <button
          type="button"
          className="button button--ghost"
          disabled={disabled}
          onClick={editor.undo}
        >
          Undo
        </button>
      )}
      <button
        className="button button--ghost"
        type="button"
        disabled={disabled || !editor.valid || !editor.hasContent}
        onClick={() => editor.refine(request, onOrganized)}
      >
        <SparkIcon />
        {editor.refining ? "Refining…" : "Refine direction"}
      </button>
    </>
  );
}

export function FocusPicker({
  draft,
  disabled,
  onChange,
}: {
  draft: DirectionDraft;
  disabled: boolean;
  onChange: (focus?: number) => void;
}) {
  if (!draft.objectives?.length) return null;
  return (
    <select
      className="direction-focus"
      aria-label="Current focus"
      disabled={disabled}
      title={
        draft.focus === undefined ? "Let Pi choose an objective" : draft.objectives[draft.focus]
      }
      value={draft.focus ?? ""}
      onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
    >
      <option value="">Let Pi choose</option>
      {draft.objectives.map((item, index) => (
        <option value={index} key={index}>
          {item}
        </option>
      ))}
    </select>
  );
}

export function Objectives({ editor, disabled }: { editor: Editor; disabled: boolean }) {
  const { draft, edit, thoughts, setThoughts } = editor;
  const items = draft.objectives ?? [];
  const group = useId();
  function add() {
    edit({ ...draft, objectives: [...items, thoughts.trim()] });
    setThoughts("");
  }
  if (!items.length && !thoughts)
    return (
      <button
        type="button"
        className="button button--ghost direction-add"
        onClick={add}
        disabled={disabled}
      >
        <PlusIcon />
        Add objective
      </button>
    );
  return (
    <div className="direction-objectives">
      <div className="direction-objectives__heading">
        <strong>Focus</strong>
        <label>
          <input
            type="radio"
            name={group}
            checked={draft.focus === undefined}
            disabled={disabled}
            onChange={() => editor.selectFocus()}
          />
          Let Pi choose
        </label>
      </div>
      {items.map((item, index) => (
        <div
          key={index}
          className="direction-objective"
          data-focused={draft.focus === index || undefined}
        >
          <input
            type="radio"
            name={group}
            aria-label={`Focus on objective ${index + 1}`}
            checked={draft.focus === index}
            disabled={disabled}
            onChange={() => editor.selectFocus(index)}
          />
          <textarea
            rows={1}
            aria-label={`Objective ${index + 1}`}
            placeholder="What would you like to achieve?"
            value={item}
            disabled={disabled}
            onChange={(e) =>
              edit({
                ...draft,
                objectives: items.map((value, i) => (index === i ? e.target.value : value)),
              })
            }
          />
          <button
            className="icon-button"
            type="button"
            aria-label={`Remove objective ${index + 1}`}
            disabled={disabled}
            onClick={() => editor.remove(index)}
          >
            <CloseIcon />
          </button>
        </div>
      ))}
      <div className="direction-thoughts">
        <textarea
          aria-label="New thoughts"
          rows={2}
          placeholder="Add thoughts here. Refine to organize them or add as one objective."
          disabled={disabled}
          value={thoughts}
          onChange={(e) => {
            edit(draft);
            setThoughts(e.target.value);
          }}
        />
        <button
          type="button"
          className="button button--secondary"
          onClick={add}
          disabled={disabled || !thoughts.trim()}
        >
          Add
        </button>
      </div>
    </div>
  );
}
