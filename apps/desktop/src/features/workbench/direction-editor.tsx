import { useId, useState } from "react";
import {
  mergeRefinement,
  sameDirection,
  readDirection,
  refinementInput,
  type DirectionDraft,
} from "../../../contracts/project-direction";
import { CheckIcon, CloseIcon, PlusIcon, SparkIcon } from "../../ui/icons";

export function useDirectionEditor(
  initial: DirectionDraft = { text: "" },
  preview?: DirectionDraft,
) {
  const [draft, setDraft] = useState<DirectionDraft>(() => readDirection(preview ?? initial));
  const [thoughts, setThoughts] = useState("");
  const [previous, setPrevious] = useState<{ draft: DirectionDraft; thoughts: string } | undefined>(
    preview ? { draft: readDirection(initial), thoughts: "" } : undefined,
  );
  const [removals, setRemovals] = useState<number[]>([]);
  const [refining, setRefining] = useState(false);
  const [error, setError] = useState("");

  function reset(next: DirectionDraft) {
    setRemovals([]);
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
        const { suggestedRemovals = [], ...next } = mergeRefinement(draft, reply);
        if (!suggestedRemovals.length && sameDirection(next, draft)) {
          if (thoughts.trim())
            setError("Pi returned the same direction. Your thoughts are still here.");
          return;
        }
        if (onOrganized && next.objectives?.length) {
          onOrganized(next);
          return;
        }
        setPrevious({ draft, thoughts });
        setRemovals(suggestedRemovals);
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
  function reopen(index: number) {
    const item = draft.completed?.[index];
    if (!item) return;
    setPrevious({ draft, thoughts });
    setDraft({
      ...draft,
      completed: draft.completed?.filter((_, i) => i !== index),
      objectives: [...(draft.objectives ?? []), item],
    });
  }
  function remove(index: number, complete = false) {
    const item = draft.objectives?.[index];
    setRemovals(removals.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i)));
    const focus = draft.focus;
    setPrevious({ draft, thoughts });
    setDraft({
      ...draft,
      completed:
        complete && item?.trim() ? [...(draft.completed ?? []), item.trim()] : draft.completed,
      objectives:
        draft.objectives?.length === 1
          ? undefined
          : draft.objectives?.filter((_, i) => i !== index),
      focus: focus === undefined || focus === index ? undefined : focus > index ? focus - 1 : focus,
    });
  }
  function undo() {
    if (!previous) return;
    setRemovals([]);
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
    reopen,
    removals,
    keep: (index: number) => setRemovals(removals.filter((i) => i !== index)),
    selectFocus: (focus?: number) => setDraft({ ...draft, focus }),
    previous,
    undo,
    thoughts,
    setThoughts,
    valid,
    ready: valid && !removals.length && !thoughts.trim(),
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
        disabled={
          disabled ||
          !editor.valid ||
          editor.removals.length > 0 ||
          (!editor.hasContent && !editor.thoughts.trim())
        }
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

export function Objectives({
  editor,
  disabled,
  request,
  needsModel,
}: {
  editor: Editor;
  disabled: boolean;
  request: (text: string) => Promise<string>;
  needsModel: boolean;
}) {
  const { draft, edit, thoughts, setThoughts } = editor;
  const items = draft.objectives ?? [];
  const group = useId();

  if (!items.length && !thoughts && !draft.completed?.length)
    return (
      <button
        type="button"
        className="button button--ghost direction-add"
        onClick={() => edit({ ...draft, objectives: [""] })}
        disabled={disabled}
      >
        <PlusIcon />
        Add objective
      </button>
    );
  return (
    <div className="direction-objectives">
      {items.length > 0 && (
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
      )}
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
          {editor.removals.includes(index) ? (
            <>
              <strong>Remove?</strong>
              <button
                type="button"
                className="button button--ghost"
                disabled={disabled}
                onClick={() => editor.keep(index)}
              >
                Keep
              </button>
            </>
          ) : (
            <button
              type="button"
              className="icon-button"
              title="Mark complete"
              aria-label={`Mark objective ${index + 1} complete`}
              disabled={disabled || !item.trim()}
              onClick={() => editor.remove(index, true)}
            >
              <CheckIcon />
            </button>
          )}
          <button
            title="Remove"
            className={editor.removals.includes(index) ? "button button--secondary" : "icon-button"}
            type="button"
            aria-label={`Remove objective ${index + 1}`}
            disabled={disabled}
            onClick={() => editor.remove(index)}
          >
            {editor.removals.includes(index) ? "Remove" : <CloseIcon />}
          </button>
        </div>
      ))}
      <div className="direction-thoughts">
        <textarea
          aria-label="New thoughts"
          rows={2}
          placeholder="What’s on your mind? Add ideas or tell Pi what changed."
          disabled={disabled}
          value={thoughts}
          onChange={(e) => {
            edit(draft);
            setThoughts(e.target.value);
          }}
        />
        <RefineControls editor={editor} disabled={disabled || needsModel} request={request} />
      </div>
      {Boolean(draft.completed?.length) && (
        <details>
          <summary>Completed ({draft.completed?.length})</summary>
          {draft.completed?.map((item, index) => (
            <div key={index} className="direction-objectives__heading">
              <span>{item}</span>
              <button
                className="button button--ghost"
                type="button"
                disabled={disabled}
                onClick={() => editor.reopen(index)}
              >
                Reopen
              </button>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
