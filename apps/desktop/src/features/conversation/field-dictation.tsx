import { useEffect, useEffectEvent, useState } from "react";
import { CloseIcon, MicrophoneIcon, StopSquareIcon } from "../../ui/icons";
import { useDictation } from "./hooks/use-dictation";

interface Field {
  name: string;
  text: string;
  write: (next: string) => void;
}

// Share one native speech session between the editable fields in a form.
// Only a final result changes the draft. There is no send or submit action.
export function useFieldDictation() {
  const [field, setField] = useState<Field>();
  const speech = useDictation(field?.text ?? "", (text) => field?.write(text));
  const active = speech.phase !== null;
  // Recording disables the input, so Escape can arrive with focus on the document.
  const cancel = useEffectEvent(speech.cancel);
  useEffect(() => {
    if (!active) return;
    function stopRecording(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
    window.addEventListener("keydown", stopRecording, true);
    return () => window.removeEventListener("keydown", stopRecording, true);
  }, [active]);
  function value(name: string, text: string) {
    return active && field?.name === name ? speech.preview : text;
  }
  function button(name: string, text: string, write: Field["write"], disabled: boolean) {
    if (!speech.available || (active && field?.name !== name)) return null;
    const label = active ? "Stop dictation" : "Dictate " + name;
    return (
      <>
        {active && (
          <span role="status" className="field-dictation-status">
            {speech.phase === "recording"
              ? "Listening…"
              : speech.phase === "stopping"
                ? "Finishing…"
                : "Starting…"}
          </span>
        )}
        <button
          type="button"
          className="icon-button composer-dictation__toggle"
          aria-label={label}
          title={label}
          aria-pressed={active}
          disabled={active ? speech.phase !== "recording" : disabled}
          onClick={() => {
            if (!active) setField({ name, text, write });
            speech.toggle();
          }}
        >
          {active ? <StopSquareIcon /> : <MicrophoneIcon />}
        </button>
        {active && (
          <button
            type="button"
            className="icon-button"
            aria-label="Cancel dictation"
            title="Cancel dictation"
            onClick={speech.cancel}
          >
            <CloseIcon />
          </button>
        )}
      </>
    );
  }
  return { active, value, button, error: speech.error };
}
