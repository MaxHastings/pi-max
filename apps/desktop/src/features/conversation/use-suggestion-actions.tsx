import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sessionKey, type SessionSnapshot, type SessionRef } from "@pi-gui/session-driver";
import type {
  PrepareTaskDraftInput,
  ProjectSuggestionSource,
} from "../../../contracts/code-suggestion";
import type { AutoRunState } from "../../../contracts/desktop-state";
import type { PiDesktopApi } from "../../../contracts/ipc";
import {
  discoveryReference,
  latestSuggestionTurn,
  suggestedDecision,
  suggestedTask,
  type DecisionSelection,
  type SuggestionAction,
} from "../../../contracts/suggestion-turn";
import type { TimelineTranscriptItem } from "../../../contracts/timeline-types";
import { suggestionGoalChanges } from "../workbench/project-goal";
import { TaskDraft } from "./task-draft";

interface Draft {
  readonly target: PrepareTaskDraftInput;
  readonly initialText?: string;
  readonly saved: { current: string | undefined; scope?: string };
  readonly approvedFiles?: readonly string[];
}

export function useSuggestionActions(
  api: PiDesktopApi | undefined,
  target: SessionRef | null,
  transcript: readonly TimelineTranscriptItem[],
  jumpToLatest: () => void,
  active: boolean,
  session: Pick<SessionSnapshot, "status" | "lastRunOutcome" | "archivedAt"> | null | undefined,
  keepPriorContext: boolean,
  unavailable: boolean,
  autoRun?: AutoRunState,
) {
  const running = session?.status === "running";
  const autoRunning = autoRun?.status === "running";
  const outcome = session?.lastRunOutcome;
  const suggestion = useMemo(
    () => (unavailable ? undefined : latestSuggestionTurn(transcript, outcome)),
    [unavailable, transcript, outcome],
  );
  const key = target ? sessionKey(target) : undefined;
  const pending = useRef(new Set<string>());
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const reveal = useRef<{ key: string; lastId: string | undefined } | undefined>(undefined);
  const [failure, setFailure] = useState<{ key: string; detail: string }>();
  const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(() => new Map());
  const draft = key ? drafts.get(key) : undefined;
  const begin = useCallback(
    (
      source: PrepareTaskDraftInput["source"],
      initialText?: string,
      text?: string,
      approvedFiles?: readonly string[],
    ) => {
      if (!key || !target || !active || running || pending.current.has(key)) return;
      setDrafts((current) =>
        current.has(key)
          ? current
          : new Map(current).set(key, {
              target: { ...target, source },
              initialText,
              saved: { current: text },
              approvedFiles,
            }),
      );
    },
    [key, target, active, running],
  );
  function close() {
    if (!key) return;
    setDrafts((current) => {
      if (current.get(key) !== draft) return current;
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  }
  const lastId = transcript.at(-1)?.id;
  useEffect(() => {
    const request = reveal.current;
    if (request && request.key === key && request.lastId !== lastId) {
      reveal.current = undefined;
      jumpToLatest();
    }
  }, [jumpToLatest, key, lastId]);

  const send = useCallback(
    (action: SuggestionAction) => {
      if (!target || !api || !key || pending.current.has(key))
        return Promise.reject(new Error("Wait for the current request to finish."));
      pending.current.add(key);
      setPendingKeys(new Set(pending.current));
      reveal.current = { key, lastId };
      setFailure(undefined);
      return api
        .sendSuggestion(target, action)
        .finally(() => {
          pending.current.delete(key);
          setPendingKeys(new Set(pending.current));
        })
        .catch((error: unknown) => {
          if (reveal.current?.key === key) reveal.current = undefined;
          throw error;
        });
    },
    [api, key, lastId, target],
  );
  const act = useCallback(
    (action: SuggestionAction) => {
      if (!key) return;
      send(action).catch((error: unknown) => {
        setFailure({
          key,
          detail:
            error instanceof Error
              ? error.message.replace(/^Error invoking remote method .*?: Error: /, "")
              : "Couldn’t send this suggestion request.",
        });
      });
    },
    [send, key],
  );
  const open = useCallback(
    (source: ProjectSuggestionSource, approvedFiles?: readonly string[]) => {
      if (draft) return;
      const { intent, location, passage, quote } = source;
      if (intent === "create-task")
        begin({ location, passage, quote }, undefined, undefined, approvedFiles);
      else act({ action: "discover", source: { ...source, intent } });
    },
    [act, begin, draft],
  );
  const waiting = unavailable || (key !== undefined && pendingKeys.has(key));
  const reference = useMemo(() => {
    if (!suggestion) return;
    const text = discoveryReference(transcript);
    return text ? { quote: { kind: "discovery" as const, text } } : undefined;
  }, [suggestion, transcript]);
  /**
   * Recover an approved task's own wording for review: verbatim, with no rewrite and no new run.
   * It never carries a discovery reference, so a newer Build suggestion cannot attach itself to an
   * older task, and it stays absent whenever opening it would do nothing.
   */
  const retryTask = useCallback(
    (initialText: string, approvedFiles?: readonly string[]) =>
      begin(undefined, initialText, initialText, approvedFiles),
    [begin],
  );
  const canRetry = active && !session?.archivedAt && !running && !autoRunning && !waiting && !draft;
  const onSuggest =
    active && !session?.archivedAt && !running && !autoRunning && !draft ? open : undefined;
  const startAuto = useCallback(() => {
    if (!onSuggest || waiting) return;
    act({ action: "auto-start" });
  }, [act, onSuggest, waiting]);
  const stopAuto = useCallback(() => {
    if (!target || !api || !key) return;
    api.sendSuggestion(target, { action: "auto-stop" }).catch((error: unknown) => {
      setFailure({
        key,
        detail:
          error instanceof Error
            ? error.message.replace(/^Error invoking remote method .*?: Error: /, "")
            : "Couldn’t pause Auto.",
      });
    });
  }, [api, key, target]);
  const dismissAuto = useCallback(() => {
    if (!target || !api) return;
    void api.sendSuggestion(target, { action: "auto-dismiss" }).catch(() => undefined);
  }, [api, target]);
  const proposal = useMemo(() => {
    if (!onSuggest || waiting) return;
    const task = suggestedTask(suggestion);
    if (task) {
      return {
        kind: "task" as const,
        ...task,
        start: () => act({ action: "create-task", text: task.text, source: reference ?? {} }),
        edit: () => begin(reference, task.text, task.text),
        another: () => act({ action: "another", messageId: task.messageId }),
      };
    }
    const decision = unavailable ? undefined : suggestedDecision(transcript, outcome);
    if (decision) {
      return {
        kind: "decision" as const,
        ...decision,
        submit: (selections: readonly DecisionSelection[], saveToDirection: boolean) => {
          if (!key) return;
          send({
            action: "decide",
            messageId: decision.messageId,
            selections,
            ...(saveToDirection ? { saveToDirection: true } : {}),
          })
            .catch((error: unknown) => {
              setFailure({
                key,
                detail:
                  error instanceof Error
                    ? error.message.replace(/^Error invoking remote method .*?: Error: /, "")
                    : "Couldn’t send this decision.",
              });
            })
            .finally(() => {
              if (saveToDirection) suggestionGoalChanges.dispatchEvent(new Event("change"));
            });
        },
        delegate: () => act({ action: "delegate-decision", messageId: decision.messageId }),
        digDeeper: (question: string) =>
          act({ action: "dig-deeper", messageId: decision.messageId, question }),
      };
    }
  }, [
    suggestion,
    onSuggest,
    waiting,
    unavailable,
    transcript,
    outcome,
    act,
    send,
    key,
    reference,
    begin,
  ]);
  return {
    act,
    review: (initialText: string) => begin(reference, initialText),
    retryTask: canRetry ? retryTask : undefined,
    open,
    onSuggest,
    autoRun,
    startAuto: onSuggest && !waiting ? startAuto : undefined,
    stopAuto,
    dismissAuto,
    proposal,
    suggestion: proposal ? undefined : suggestion,
    pending: waiting,
    error: failure?.key === key ? failure?.detail : undefined,
    taskEditor:
      api && active && !running && draft ? (
        <TaskDraft
          key={key}
          api={api}
          target={draft.target}
          initialText={draft.initialText}
          saved={draft.saved}
          keepPriorContext={keepPriorContext}
          fileScope
          approvedFiles={draft.approvedFiles}
          onClose={close}
          onStart={(text, files) =>
            send({
              action: "create-task",
              source: draft.target.source ?? {},
              text,
              ...(files ? { files } : {}),
            })
          }
        />
      ) : null,
  };
}
