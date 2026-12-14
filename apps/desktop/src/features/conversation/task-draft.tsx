import { useFieldDictation } from "./field-dictation";
import { useEffect, useId, useRef, useState } from "react";

import {
  MAX_TASK_DRAFT_LENGTH,
  type PrepareTaskDraftInput,
} from "../../../contracts/code-suggestion";
import type { PiDesktopApi } from "../../../contracts/ipc";

import { CheckIcon, SparkIcon } from "../../ui/icons";
import { taskFileEntries, taskFileScopeLabel } from "./task-file-scope";

export function TaskDraft({
  api,
  target,
  initialText = "",
  saved,
  keepPriorContext = false,
  fileScope = false,
  approvedFiles,
  onStart,
  onClose,
}: {
  readonly api: PiDesktopApi;
  readonly initialText?: string;
  readonly saved?: { current: string | undefined; scope?: string };
  readonly keepPriorContext?: boolean;
  /** Offers named files, which narrow the task to read and edit only those files. */
  readonly fileScope?: boolean;
  readonly approvedFiles?: readonly string[];
  readonly target: PrepareTaskDraftInput;
  readonly onStart: (text: string, files?: readonly string[]) => Promise<void>;
  readonly onClose: () => void;
}) {
  const quote = target.source?.quote;
  const fixing = quote?.kind === "fix";
  const title = useId();
  const scopeId = useId();
  const [resume] = useState(() => saved?.current);
  const input = useRef<HTMLTextAreaElement>(null);
  const [scopeInput, setScopeInput] = useState(
    () => approvedFiles?.join("\n") ?? saved?.scope ?? "",
  );
  const scope = fileScope ? taskFileEntries(scopeInput) : [];
  const seed = quote?.kind === "selection" ? quote.text : initialText;
  const reviewing = Boolean(initialText);
  const oversized = initialText.length > MAX_TASK_DRAFT_LENGTH;
  // Keep a recommendation separate until a rewrite succeeds or the user chooses it.
  const [awaitingTask, setAwaitingTask] = useState(reviewing && resume === undefined);
  const [draft, updateDraft] = useState(resume ?? (reviewing ? "" : seed));
  function setDraft(text: string) {
    if (saved) saved.current = text;
    updateDraft(text);
  }
  const [previous, setPrevious] = useState<string>();
  const revision = useRef(0);
  const [reference, setReference] = useState(quote?.text);
  const [loading, setLoading] = useState(
    Boolean(target.source?.location || target.source?.passage),
  );
  const [referenceError, setReferenceError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"refine" | "start">();

  function refine(original: string) {
    const id = ++revision.current;
    setBusy("refine");
    setError("");
    api.prepareTaskDraft({ ...target, text: original }).then(
      (result) => {
        if (id !== revision.current) return;
        if (
          awaitingTask &&
          (!result.text ||
            result.text.trim().replace(/\s+/g, " ") === original.trim().replace(/\s+/g, " "))
        ) {
          setError(
            "Pi returned the original recommendation. Retry or use the original and edit it.",
          );
        } else if (result.text && result.text !== original) {
          setAwaitingTask(false);
          setPrevious(original);
          setDraft(result.text);
        }
        setBusy(undefined);
      },
      (failure: unknown) => {
        if (id !== revision.current) return;
        setError(describeError(failure));
        setBusy(undefined);
      },
    );
  }

  useEffect(() => {
    input.current?.focus();
    let active = true;
    if (target.source?.location || target.source?.passage) {
      api.prepareTaskDraft(target).then(
        (result) => {
          if (!active) return;
          setReference(result.reference);
          setLoading(false);
          if (resume === undefined && target.source?.passage && result.reference) {
            setDraft(result.reference);
            refine(result.reference);
          }
        },
        (failure: unknown) => {
          if (!active) return;
          setReferenceError(describeError(failure));
          setLoading(false);
        },
      );
    } else if (resume === undefined && oversized) {
      setError("This recommendation is too long to refine. Use the original and shorten it first.");
    } else if (resume === undefined && seed && seed.length <= MAX_TASK_DRAFT_LENGTH) {
      refine(seed);
    }
    return () => {
      active = false;
      revision.current++;
    };
  }, [api, target, seed, oversized, resume]);

  const instruction = fixing ? "Fix the reported problem and verify the correction.\n\n" : "";
  const limit = MAX_TASK_DRAFT_LENGTH - instruction.length;
  const tooLong = draft.length > limit;
  const preparing = awaitingTask && !error;
  const refining = preparing || busy === "refine";
  const voice = useFieldDictation();
  function editTask(text: string) {
    revision.current++;
    setBusy(undefined);
    setPrevious(undefined);
    setDraft(text);
    setError("");
  }
  const canSubmit =
    !voice.active &&
    !awaitingTask &&
    !refining &&
    !!draft.trim() &&
    !tooLong &&
    (!fileScope || (approvedFiles === undefined && !scopeInput) || scope.length > 0) &&
    busy !== "start" &&
    !loading &&
    !referenceError;

  function start() {
    if (!canSubmit) return;
    revision.current++;
    setBusy("start");
    setError("");
    onStart(instruction + draft.trim(), scope.length ? scope : undefined).then(
      onClose,
      (failure: unknown) => {
        setError(describeError(failure));
        setBusy(undefined);
        input.current?.focus();
      },
    );
  }

  return (
    <section
      className="task-draft"
      aria-labelledby={title}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing && busy !== "start") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="task-draft__heading">
        <h2 id={title} className="task-draft__title">
          {fixing ? "Request a fix" : initialText ? "Review task" : "Create task"}
        </h2>
        <span className="task-draft__status" role="status">
          {refining ? (
            <>
              <span className="task-draft__spinner" aria-hidden="true" />
              Refining task…
            </>
          ) : previous !== undefined && !error ? (
            <>
              <CheckIcon />
              Task refined
            </>
          ) : null}
        </span>
      </div>
      <p className="task-draft__body">
        {target.source?.location && !fileScope
          ? "The reference guides Pi. It does not limit which files Pi can change."
          : keepPriorContext
            ? "Uses this conversation"
            : "Starts with fresh context"}
        {refining && !reviewing && " · Edit now to keep your own wording."}
      </p>
      {fixing && <p className="task-draft__body">{instruction}</p>}
      {reviewing && resume !== initialText && (
        <details className="task-draft__reference">
          <summary>Original recommendation</summary>
          <pre>{initialText}</pre>
        </details>
      )}
      <textarea
        ref={input}
        className="task-draft__editor"
        aria-label="Task"
        placeholder={
          awaitingTask
            ? preparing
              ? "The editable task will appear here."
              : "No task prepared yet."
            : fixing
              ? "What went wrong? Describe what you expected instead."
              : "What do you want Pi to do?"
        }
        value={voice.value("task", draft)}
        maxLength={limit}
        readOnly={voice.active || loading || busy === "start" || awaitingTask}
        onChange={(event) => editTask(event.currentTarget.value)}
      />
      {loading && (
        <p className="task-draft__body" role="status">
          Loading reference…
        </p>
      )}
      {reference && (
        <details
          className="task-draft__reference"
          open={!reviewing && !fixing && !target.source?.passage && !quote}
        >
          <summary>
            {reviewing
              ? "Discovery context included with task"
              : fixing
                ? "Previous change included for context"
                : target.source?.passage || quote
                  ? "Selected text included with task"
                  : "Reference"}
          </summary>
          <pre>{reference}</pre>
        </details>
      )}
      {fileScope && (
        <div className="task-draft__scope">
          <label className="task-draft__scope-label" htmlFor={scopeId}>
            Files Pi may read and edit
          </label>
          <textarea
            id={scopeId}
            className="task-draft__editor task-draft__scope-input"
            placeholder="One project-relative path per line"
            value={scopeInput}
            disabled={busy === "start"}
            readOnly={approvedFiles !== undefined}
            onChange={(event) => {
              if (saved) saved.scope = event.currentTarget.value;
              setScopeInput(event.currentTarget.value);
              setError("");
            }}
          />
          <p className="task-draft__body" aria-live="polite" data-testid="task-file-scope">
            {scope.length === 0 && (approvedFiles || scopeInput)
              ? "Enter an existing project file to start."
              : taskFileScopeLabel(scope)}
          </p>
        </div>
      )}
      {tooLong && <p role="alert">Shorten this task to {limit} characters before starting.</p>}
      {(voice.error || referenceError || error) && (
        <p className="settings-warning" role="alert">
          {voice.error || referenceError || error}
        </p>
      )}
      <div className="task-draft__actions">
        {!awaitingTask && voice.button("task", draft, editTask, loading || !!busy)}
        {awaitingTask ? (
          <>
            {error && !oversized && (
              <button
                type="button"
                className="button button--secondary"
                onClick={() => refine(initialText)}
              >
                Retry
              </button>
            )}
            <button
              type="button"
              className="button button--ghost task-draft__refine"
              onClick={() => {
                revision.current++;
                setBusy(undefined);
                setAwaitingTask(false);
                setDraft(initialText);
                setError("");
                input.current?.focus();
              }}
            >
              Use original
            </button>
          </>
        ) : (
          <button
            className="button button--ghost task-draft__refine"
            type="button"
            disabled={!canSubmit}
            onClick={() => refine(draft.trim())}
          >
            <SparkIcon />
            Refine
          </button>
        )}
        {previous !== undefined && (
          <button
            type="button"
            className="button"
            disabled={!!busy || voice.active}
            onClick={() => {
              setDraft(previous);
              setPrevious(undefined);
              setError("");
              input.current?.focus();
            }}
          >
            {reviewing && previous === initialText ? "Use original" : "Undo"}
          </button>
        )}
        <button className="button" type="button" disabled={busy === "start"} onClick={onClose}>
          Cancel
        </button>
        <button
          className="button button--primary"
          type="button"
          onClick={start}
          disabled={!canSubmit}
        >
          {busy === "start" ? "Starting…" : "Start task"}
        </button>
      </div>
    </section>
  );
}

function describeError(error: unknown): string {
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, "")
    : "Couldn’t prepare the task.";
}
