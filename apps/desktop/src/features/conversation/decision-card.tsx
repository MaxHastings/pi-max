import { useId, useState, type FormEvent } from "react";
import type { DecisionFork, DecisionSelection } from "../../../contracts/suggestion-turn";

const OTHER_CHOICE = "__other__";

interface DecisionCardProps {
  readonly forks: readonly DecisionFork[];
  readonly onSubmit: (selections: readonly DecisionSelection[], saveToDirection: boolean) => void;
  readonly onDelegate: () => void;
}

export function DecisionCard({ forks, onSubmit, onDelegate }: DecisionCardProps) {
  const idPrefix = useId();
  const [selected, setSelected] = useState<Record<number, string>>({});
  const [customText, setCustomText] = useState<Record<number, string>>({});
  const [saveToDirection, setSaveToDirection] = useState(false);

  const resolvedSelections: (DecisionSelection | undefined)[] = forks.map((fork, index) => {
    const picked = selected[index];
    if (!picked) return undefined;
    const choice = picked === OTHER_CHOICE ? (customText[index] ?? "").trim() : picked;
    return choice ? { question: fork.question, choice } : undefined;
  });
  const ready = resolvedSelections.every(
    (entry): entry is DecisionSelection => entry !== undefined,
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    onSubmit(resolvedSelections, saveToDirection);
  }

  return (
    <form
      className="task-proposal decision-card"
      aria-label={forks.length === 1 ? "Decision needed" : "Decisions needed"}
      onSubmit={handleSubmit}
    >
      <strong>{forks.length === 1 ? "Decision needed" : "Decisions needed"}</strong>
      <div className="decision-card__forks">
        {forks.map((fork, forkIndex) => {
          const groupName = `${idPrefix}-fork-${forkIndex}`;
          const picked = selected[forkIndex];
          const otherSelected = picked === OTHER_CHOICE;
          return (
            <fieldset className="decision-card__fork" key={`${forkIndex}:${fork.question}`}>
              <legend className="decision-card__question">
                {forks.length > 1 ? `${forkIndex + 1}. ` : ""}
                {fork.question}
              </legend>
              {fork.evidence ? <p className="decision-card__evidence">{fork.evidence}</p> : null}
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
                          setSelected((current) => ({ ...current, [forkIndex]: option.label }))
                        }
                      />
                      <span className="decision-card__option-body">
                        <span className="decision-card__option-head">
                          <span className="decision-card__option-label">{option.label}</span>
                          {option.recommended ? (
                            <span className="decision-card__badge">Recommended</span>
                          ) : null}
                        </span>
                        {option.tradeoff ? (
                          <span className="decision-card__tradeoff">{option.tradeoff}</span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
                <div
                  className={`decision-card__option decision-card__option--other${otherSelected ? " decision-card__option--selected" : ""}`}
                >
                  <label className="decision-card__other-toggle" htmlFor={`${groupName}-other`}>
                    <input
                      id={`${groupName}-other`}
                      type="radio"
                      name={groupName}
                      value={OTHER_CHOICE}
                      checked={otherSelected}
                      onChange={() =>
                        setSelected((current) => ({ ...current, [forkIndex]: OTHER_CHOICE }))
                      }
                    />
                    <span className="decision-card__option-label">Other…</span>
                  </label>
                  {otherSelected ? (
                    <input
                      type="text"
                      className="decision-card__other-input"
                      aria-label={`Custom answer for ${fork.question}`}
                      placeholder="Write your own choice…"
                      value={customText[forkIndex] ?? ""}
                      maxLength={500}
                      autoFocus
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setCustomText((current) => ({ ...current, [forkIndex]: value }));
                      }}
                    />
                  ) : null}
                </div>
              </div>
            </fieldset>
          );
        })}
      </div>
      <label className="decision-card__remember">
        <input
          type="checkbox"
          checked={saveToDirection}
          onChange={(event) => setSaveToDirection(event.currentTarget.checked)}
        />
        <span>Add choices to Project Direction</span>
      </label>
      <div className="task-proposal__actions">
        <button type="submit" className="button button--primary" disabled={!ready}>
          Propose task
        </button>
        <button type="button" className="button button--ghost" onClick={onDelegate}>
          Let Pi decide
        </button>
      </div>
    </form>
  );
}
