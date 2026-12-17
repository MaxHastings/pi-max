import { useId, useState, type FormEvent, type ReactNode } from "react";
import type { DecisionFork, DecisionSelection } from "../../../contracts/suggestion-turn";

const OTHER_CHOICE = "__other__";

interface DecisionCardProps {
  readonly forks: readonly DecisionFork[];
  readonly onSubmit: (selections: readonly DecisionSelection[], saveToDirection: boolean) => void;
  readonly onDelegate: () => void;
  readonly onDigDeeper: (question: string) => void;
}

function renderInlineCode(text: string): ReactNode {
  if (!text.includes("`")) return text;
  const parts = text.split(/(`[^`\n]+`)/g);
  return parts.map((part, index) =>
    part.length > 2 && part.startsWith("`") && part.endsWith("`") ? (
      <code key={index} className="decision-card__code">
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    ),
  );
}

export function DecisionCard({ forks, onSubmit, onDelegate, onDigDeeper }: DecisionCardProps) {
  const idPrefix = useId();
  const [activeIndex, setActiveIndex] = useState(0);
  const [selected, setSelected] = useState<Record<number, string>>({});
  const [customText, setCustomText] = useState<Record<number, string>>({});
  const [saveToDirection, setSaveToDirection] = useState(false);

  const safeIndex = Math.min(activeIndex, Math.max(0, forks.length - 1));
  const fork = forks[safeIndex];
  const isMulti = forks.length > 1;
  const isLast = safeIndex === forks.length - 1;

  const resolvedSelections: (DecisionSelection | undefined)[] = forks.map((entry, index) => {
    const picked = selected[index];
    if (!picked) return undefined;
    const choice = picked === OTHER_CHOICE ? (customText[index] ?? "").trim() : picked;
    return choice ? { question: entry.question, choice } : undefined;
  });
  const currentAnswered = resolvedSelections[safeIndex] !== undefined;
  const ready = resolvedSelections.every(
    (entry): entry is DecisionSelection => entry !== undefined,
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isLast) {
      if (currentAnswered) setActiveIndex(safeIndex + 1);
      return;
    }
    if (!ready) return;
    onSubmit(resolvedSelections, saveToDirection);
  }

  if (!fork) return null;

  const groupName = `${idPrefix}-fork-${safeIndex}`;
  const picked = selected[safeIndex];
  const otherSelected = picked === OTHER_CHOICE;

  return (
    <form
      className="task-proposal decision-card"
      aria-label={isMulti ? "Decisions needed" : "Decision needed"}
      onSubmit={handleSubmit}
    >
      <div className="decision-card__header">
        <strong>{isMulti ? "Decisions needed" : "Decision needed"}</strong>
        {isMulti ? (
          <div className="decision-card__stepper" role="tablist" aria-label="Decision steps">
            <span className="decision-card__step-count">
              {safeIndex + 1} of {forks.length}
            </span>
            <div className="decision-card__step-pills">
              {forks.map((entry, index) => {
                const answered = resolvedSelections[index] !== undefined;
                const active = index === safeIndex;
                return (
                  <button
                    key={`${index}:${entry.question}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-label={`Decision ${index + 1} of ${forks.length}${answered ? " (answered)" : ""}`}
                    className={`decision-card__step-pill${active ? " decision-card__step-pill--active" : ""}${answered ? " decision-card__step-pill--answered" : ""}`}
                    onClick={() => setActiveIndex(index)}
                  >
                    {index + 1}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>

      <fieldset className="decision-card__fork" key={`${safeIndex}:${fork.question}`}>
        <legend className="decision-card__question">{renderInlineCode(fork.question)}</legend>
        {fork.evidence ? (
          <details className="decision-card__evidence-details">
            <summary className="decision-card__evidence-toggle">Why this came up</summary>
            <p className="decision-card__evidence">{renderInlineCode(fork.evidence)}</p>
          </details>
        ) : null}
        <div className="decision-card__options">
          {fork.options.map((option, optionIndex) => {
            const isChecked = picked === option.label;
            const inputId = `${groupName}-opt-${optionIndex}`;
            return (
              <label
                key={option.label}
                htmlFor={inputId}
                className={`decision-card__option${isChecked ? " decision-card__option--selected" : ""}`}
              >
                <input
                  id={inputId}
                  type="radio"
                  name={groupName}
                  value={option.label}
                  checked={isChecked}
                  onChange={() =>
                    setSelected((current) => ({ ...current, [safeIndex]: option.label }))
                  }
                />
                <span className="decision-card__option-body">
                  <span className="decision-card__option-head">
                    <span className="decision-card__option-label">
                      {renderInlineCode(option.label)}
                    </span>
                    {option.recommended ? (
                      <span className="decision-card__badge">Recommended</span>
                    ) : null}
                  </span>
                  {option.tradeoff ? (
                    <span className="decision-card__tradeoff">
                      {renderInlineCode(option.tradeoff)}
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
          {otherSelected ? (
            <div className="decision-card__option decision-card__option--other decision-card__option--selected">
              <label className="decision-card__other-toggle" htmlFor={`${groupName}-other`}>
                <input
                  id={`${groupName}-other`}
                  type="radio"
                  name={groupName}
                  value={OTHER_CHOICE}
                  checked
                  onChange={() =>
                    setSelected((current) => ({ ...current, [safeIndex]: OTHER_CHOICE }))
                  }
                />
                <span className="decision-card__option-label">Custom answer</span>
              </label>
              <input
                type="text"
                className="decision-card__other-input"
                aria-label={`Custom answer for ${fork.question}`}
                placeholder="Write your own choice…"
                value={customText[safeIndex] ?? ""}
                maxLength={500}
                autoFocus
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setCustomText((current) => ({ ...current, [safeIndex]: value }));
                }}
              />
            </div>
          ) : (
            <button
              type="button"
              className="decision-card__other-trigger"
              onClick={() => setSelected((current) => ({ ...current, [safeIndex]: OTHER_CHOICE }))}
            >
              + Custom answer
            </button>
          )}
        </div>
        {fork.rule ? (
          <p className="decision-card__rule">
            <span className="decision-card__rule-label">Rule:</span> {renderInlineCode(fork.rule)}
          </p>
        ) : null}
      </fieldset>

      {isLast ? (
        <label className="decision-card__remember">
          <input
            type="checkbox"
            checked={saveToDirection}
            onChange={(event) => setSaveToDirection(event.currentTarget.checked)}
          />
          <span>Add choices to Project Direction</span>
        </label>
      ) : null}

      <div className="task-proposal__actions">
        {isMulti && safeIndex > 0 ? (
          <button
            type="button"
            className="button button--secondary"
            onClick={() => setActiveIndex(safeIndex - 1)}
          >
            Back
          </button>
        ) : null}
        {isLast ? (
          <button type="submit" className="button button--primary" disabled={!ready}>
            Continue
          </button>
        ) : (
          <button
            type="button"
            className="button button--primary"
            disabled={!currentAnswered}
            onClick={() => setActiveIndex(safeIndex + 1)}
          >
            Next
          </button>
        )}
        <button
          type="button"
          className="button button--ghost"
          onClick={() => onDigDeeper(fork.question)}
        >
          Dig deeper
        </button>
        <button type="button" className="button button--ghost" onClick={onDelegate}>
          Let Pi decide
        </button>
      </div>
    </form>
  );
}
