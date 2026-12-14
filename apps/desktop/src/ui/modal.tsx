import {
  useCallback,
  useEffect,
  useRef,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { trapDialogFocus } from "./dialog-focus";

/**
 * `"default"` keeps the compact 560px settings card. `"large"` fills the window so a
 * long-form dialog never needs manual corner resizing.
 */
export type ModalSize = "default" | "large";

export interface ModalProps {
  readonly children: ReactNode;
  readonly size?: ModalSize;
  /** Extra panel class so a dialog can keep its own visual identity. */
  readonly className?: string;
  readonly labelledBy?: string;
  readonly describedBy?: string;
  /** Escape closes the dialog; omit it to keep Escape inert while work is pending. */
  readonly onDismiss?: () => void;
  /** Renders the panel as a form so Enter submits instead of typing a newline. */
  readonly onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  /** Backdrop clicks close the dialog, but only when the caller asks for it. */
  readonly dismissOnBackdrop?: boolean;
}

/**
 * Shared dialog shell: portals to `document.body`, paints the scrim, traps Tab focus,
 * handles Escape, and sizes the panel. Consumers own their own content and copy.
 */
export function Modal({
  children,
  size = "default",
  className,
  labelledBy,
  describedBy,
  onDismiss,
  onSubmit,
  dismissOnBackdrop = false,
}: ModalProps) {
  const panelRef = useRef<HTMLElement | null>(null);

  const attachPanel = useCallback((element: HTMLElement | null) => {
    panelRef.current = element;
  }, []);

  useEffect(() => {
    const panel = panelRef.current;
    // A dialog that already moved focus into its own field keeps that focus.
    if (!panel || panel.contains(document.activeElement)) {
      return;
    }
    panel.focus();
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Tab") {
      trapDialogFocus(event, panelRef.current);
      return;
    }
    if (event.key === "Escape" && onDismiss) {
      event.preventDefault();
      event.stopPropagation();
      onDismiss();
    }
  }

  const panelClassName = [
    "extension-dialog",
    size === "large" ? "extension-dialog--large" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const panelProps = {
    "aria-modal": true,
    "aria-describedby": describedBy,
    "aria-labelledby": labelledBy,
    className: panelClassName,
    onKeyDown: handleKeyDown,
    ref: attachPanel,
    role: "dialog" as const,
    tabIndex: -1,
  };

  return createPortal(
    <div
      className="extension-dialog-backdrop"
      onMouseDown={(event) => {
        if (dismissOnBackdrop && onDismiss && event.target === event.currentTarget) {
          onDismiss();
        }
      }}
    >
      {onSubmit ? (
        <form {...panelProps} onSubmit={onSubmit}>
          {children}
        </form>
      ) : (
        <div {...panelProps}>{children}</div>
      )}
    </div>,
    document.body,
  );
}
