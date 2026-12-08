import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";
import { presenceClass, usePresence } from "../hooks/usePresence";
import "./Modal.css";

interface ModalProps {
  open: boolean;
  title?: string;
  titleClassName?: string;
  className?: string;
  ariaLabel?: string;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
}

export function Modal({
  open,
  title,
  titleClassName,
  className,
  ariaLabel,
  onClose,
  children,
  footer,
}: ModalProps) {
  const titleId = useId();
  const overlayRef = useRef<HTMLDivElement>(null);
  useBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // With a dialog open over this one (a profile over a thread), Escape
      // closes only the top one: the last overlay in the page.
      const overlays = document.querySelectorAll(".wwz-modal-overlay");
      if (overlayRef.current && overlays[overlays.length - 1] !== overlayRef.current) return;
      onClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  // Stays mounted briefly after closing so it can animate out.
  const { mounted, state } = usePresence(open, 150);
  if (!mounted) return null;
  const motion = presenceClass(state);

  return (
    <div
      ref={overlayRef}
      className={`wwz-modal-overlay t-modal-backdrop ${motion}`}
      onClick={(event) => {
        if (open && event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className={`wwz-modal t-modal ${motion}${className ? ` ${className}` : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : ariaLabel || "Dialog"}
      >
        <div
          className={`wwz-modal-header ${title ? "" : "wwz-modal-header--solo"}`}
        >
          {title && (
            <h2
              className={`wwz-modal-title ${titleClassName || ""}`}
              id={titleId}
            >
              {title}
            </h2>
          )}
          <button
            className="wwz-modal-close"
            type="button"
            onClick={onClose}
            disabled={!open}
            aria-label="Close"
          >
            &times;
          </button>
        </div>
        {children && <div className="wwz-modal-body">{children}</div>}
        {footer && <div className="wwz-modal-footer">{footer}</div>}
      </div>
    </div>
  );
}

export default Modal;
