import { useFieldDictation } from "../conversation/field-dictation";
import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  mergeRefinement,
  sameDirection,
  readDirection,
  type DirectionDraft,
} from "../../../contracts/project-direction";
import { CheckIcon, CloseIcon, PlusIcon, SparkIcon } from "../../ui/icons";

export function useDirectionEditor(
  initial: DirectionDraft = { text: "" },
  preview?: DirectionDraft,
) {
  const voice = useFieldDictation();
  const [draft, setDraft] = useState<DirectionDraft>(() => readDirection(preview ?? initial));
  // Opening the first input is UI state. Only real objectives belong in the draft.
  const [newThoughts, setThoughts] = useState<string>();
  const thoughts = newThoughts ?? "";
  const organized = Boolean(
    draft.objectives?.length || draft.completed?.length || newThoughts !== undefined,
  );
  const [previous, setPrevious] = useState<{ draft: DirectionDraft; thoughts: string } | undefined>(
    preview ? { draft: readDirection(initial), thoughts: "" } : undefined,
  );
  const [refining, setRefining] = useState(false);
  const [error, setError] = useState("");

  function reset(next: DirectionDraft) {
    setDraft(readDirection(next));
    setThoughts(undefined);
    setPrevious(undefined);
    setError("");
  }
  function edit(next: DirectionDraft) {
    setDraft(next);
    setPrevious(undefined);
    setError("");
  }
  function accept(next: DirectionDraft) {
    setPrevious({ draft, thoughts });
    setDraft(next);
    setThoughts(undefined);
    setError("");
  }
  function addAsWritten() {
    const text = thoughts.trim();
    if (!text) return;
    const objectives = draft.objectives ?? [];
    if (objectives.includes(text)) {
      setError("This objective is already in the list.");
      return;
    }
    accept({ ...draft, objectives: [...objectives, text] });
  }
  function refine(
    request: (text: string) => Promise<string>,
    onOrganized?: (next: DirectionDraft) => void,
  ) {
    setRefining(true);
    setError("");
    request(thoughts.trim() || draft.text)
      .then((reply) => {
        setRefining(false);
        const next = mergeRefinement(draft, reply, Boolean(thoughts.trim()));
        if (sameDirection(next, draft)) {
          if (thoughts.trim())
            setError("Pi returned the same direction. Your thoughts are still here.");
          return;
        }
        if (onOrganized && next.objectives?.length) {
          onOrganized(next);
          return;
        }
        accept(next);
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
    edit(previous.draft);
    setThoughts(previous.thoughts || undefined);
  }
  const valid = !draft.objectives?.some((item) => !item.trim());
  return {
    draft,
    edit,
    reset,
    refine,
    refining,
    error: voice.error || error,
    voice,
    directionMic: (disabled: boolean) =>
      voice.button("project direction", draft.text, (text) => edit({ ...draft, text }), disabled),
    remove,
    reopen,
    selectFocus: (focus?: number) => setDraft({ ...draft, focus }),
    previous,
    undo,
    organized,
    addAsWritten,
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
  needsModel = false,
}: {
  editor: Editor;
  disabled: boolean;
  request: (text: string) => Promise<string>;
  onOrganized?: (next: DirectionDraft) => void;
  needsModel?: boolean;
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
          needsModel ||
          !editor.valid ||
          (editor.organized ? !editor.thoughts.trim() : !editor.hasContent)
        }
        onClick={() => editor.refine(request, onOrganized)}
      >
        <SparkIcon />
        {editor.refining ? "Refining…" : editor.organized ? "Refine thoughts" : "Refine direction"}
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
  function updateItem(index: number, text: string) {
    edit({ ...draft, objectives: items.map((item, i) => (i === index ? text : item)) });
  }
  function updateThoughts(text: string) {
    edit(draft);
    setThoughts(text);
  }
  const group = useId();
  const nextThought = useRef<HTMLTextAreaElement>(null);
  // Adding or undoing a thought removes the button that held keyboard focus.
  useLayoutEffect(() => {
    if (document.activeElement !== document.body || editor.refining) return;
    if (editor.previous?.thoughts || thoughts) nextThought.current?.focus();
  }, [editor.previous, editor.refining, thoughts]);
  const list = useRef<HTMLDivElement>(null);
  const count = useRef(items.length);
  useLayoutEffect(() => {
    const rows = list.current?.querySelectorAll(".direction-objective");
    const reveal =
      items.length > count.current
        ? rows?.[items.length - 1]
        : list.current?.querySelector("[data-focused]");
    reveal?.scrollIntoView({ block: "center" });
    count.current = items.length;
  }, [items.length]);

  if (!editor.organized)
    return (
      <button
        type="button"
        className="button button--ghost direction-add"
        onClick={() => setThoughts("")}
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
      <div ref={list} className="direction-list">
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
              value={editor.voice.value(`objective ${index + 1}`, item)}
              disabled={disabled}
              onChange={(e) => updateItem(index, e.target.value)}
            />
            {editor.voice.button(
              `objective ${index + 1}`,
              item,
              (text) => updateItem(index, text),
              disabled,
            )}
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
            <button
              title="Remove"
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
      <div className="direction-thoughts">
        <textarea
          ref={nextThought}
          autoFocus={!items.length && !draft.completed?.length}
          aria-label="New thoughts"
          rows={2}
          placeholder="Type or dictate an idea…"
          disabled={disabled}
          value={editor.voice.value("new thoughts", thoughts)}
          onChange={(e) => updateThoughts(e.target.value)}
        />
        {editor.voice.button("new thoughts", thoughts, updateThoughts, disabled)}
        {thoughts.trim() && (
          <button
            type="button"
            className="button button--ghost"
            disabled={disabled || !editor.valid}
            onClick={editor.addAsWritten}
          >
            Add as written
          </button>
        )}
        <RefineControls
          editor={editor}
          disabled={disabled}
          needsModel={needsModel}
          request={request}
        />
        {!items.length && !draft.completed?.length && !thoughts.trim() && (
          <button
            type="button"
            className="icon-button"
            aria-label="Close new thoughts"
            disabled={disabled}
            onClick={() => setThoughts(undefined)}
          >
            <CloseIcon />
          </button>
        )}
      </div>
    </div>
  );
}
