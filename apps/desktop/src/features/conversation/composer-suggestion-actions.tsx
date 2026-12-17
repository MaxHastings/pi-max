import { createContext, type ReactNode } from "react";
import type { useSuggestionActions } from "./use-suggestion-actions";
import { WORKFLOW_ACTIONS, type ProjectSuggestionSource } from "../../../contracts/code-suggestion";
import type { AutoRunPhase, AutoRunState } from "../../../contracts/desktop-state";
import type { latestSuggestionTurn, SuggestionAction } from "../../../contracts/suggestion-turn";
import { SparkIcon } from "../../ui/icons";

export const ProposalContext =
  createContext<ReturnType<typeof useSuggestionActions>["proposal"]>(undefined);

export interface ComposerSuggestionWorkflow {
  readonly taskEditor: ReactNode;
  readonly suggestion: ReturnType<typeof latestSuggestionTurn>;
  readonly autoRun?: AutoRunState;
  readonly startAuto?: () => void;
  readonly stopAuto: () => void;
  readonly dismissAuto: () => void;
  readonly pending: boolean;
  readonly error?: string;
  readonly review: (text: string) => void;
  readonly act: (action: SuggestionAction) => void;
  readonly open: (source: ProjectSuggestionSource) => void;
}

function autoPhaseLabel(phase: AutoRunPhase | undefined): string {
  if (phase === "maintain") return "Checking maintenance…";
  if (phase === "task") return "Running task…";
  return "Checking next step…";
}

export function ComposerAutoStatus({
  workflow,
}: {
  readonly workflow: ComposerSuggestionWorkflow;
}) {
  const { autoRun } = workflow;
  if (!autoRun) return null;

  if (autoRun.status === "running") {
    const activeStep = Math.min(autoRun.step + 1, autoRun.maxSteps);
    return (
      <div className="composer__auto-status composer__auto-status--running" role="status">
        <span className="composer__auto-dot" aria-hidden="true" />
        <span className="composer__auto-label">
          Auto · Step {activeStep}/{autoRun.maxSteps} · {autoPhaseLabel(autoRun.phase)}
        </span>
        <button
          type="button"
          className="button button--secondary composer__auto-action"
          onClick={workflow.stopAuto}
        >
          Pause Auto
        </button>
      </div>
    );
  }

  if (!autoRun.detail) return null;
  const tone =
    autoRun.stopReason === "verification-failed" || autoRun.stopReason === "error"
      ? "error"
      : autoRun.stopReason === "decision"
        ? "attention"
        : "neutral";

  return (
    <div
      className={`composer__auto-status composer__auto-status--${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      <span className="composer__auto-label">{autoRun.detail}</span>
      <button
        type="button"
        className="composer__auto-dismiss"
        aria-label="Dismiss Auto status"
        onClick={workflow.dismissAuto}
      >
        ×
      </button>
    </div>
  );
}

export function ComposerSuggestionActions({
  workflow,
}: {
  readonly workflow: ComposerSuggestionWorkflow;
}) {
  const { act } = workflow;
  // The optimistic prompt arrives before the session reports running. An absent
  // reply in that window is still pending, not a failed recommendation.
  const suggestion = workflow.pending ? undefined : workflow.suggestion;
  const anchor = suggestion?.reply ?? suggestion?.prompt;
  const task = suggestion?.preparedTask;

  const disabled = workflow.pending;

  return (
    <>
      {workflow.error && (
        <p className="composer__workflow-error" role="alert">
          {workflow.error}
        </p>
      )}
      <div className="composer__guidance" role="group" aria-label="Suggestion actions">
        {suggestion && anchor && (
          <div className="composer__recommendation">
            <button
              type="button"
              className="button button--primary composer__workflow"
              disabled={disabled}
              onClick={() =>
                suggestion.retry
                  ? act({ action: "another", messageId: anchor.id })
                  : workflow.review(task?.text ?? anchor.text)
              }
            >
              {suggestion.retry ? "Retry" : "Try this"}
            </button>
            {!suggestion.retry && (
              <button
                type="button"
                className="button button--secondary composer__workflow"
                disabled={disabled}
                onClick={() => act({ action: "another", messageId: anchor.id })}
              >
                Give me another
              </button>
            )}
          </div>
        )}
        <div className="composer__project-actions">
          {WORKFLOW_ACTIONS.map(({ intent, label }) => (
            <button
              key={intent}
              type="button"
              className="button button--secondary composer__workflow"
              disabled={disabled}
              onClick={() => workflow.open({ kind: "project", intent })}
            >
              {intent === "next-step" && <SparkIcon />}
              {label}
            </button>
          ))}
          <button
            type="button"
            className="button button--secondary composer__workflow composer__workflow--auto"
            disabled={disabled || !workflow.startAuto}
            title="Run up to 5 verified steps, pausing at any decision or failure"
            onClick={() => workflow.startAuto?.()}
          >
            Auto
          </button>
        </div>
      </div>
    </>
  );
}
