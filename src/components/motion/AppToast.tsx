import { useEffect, useState } from "react";
import type { ToastAction, ToastTone } from "../../wallet/paymentOutcome";

interface AppToastProps {
  message: string;
  tone: ToastTone;
  action?: ToastAction;
  /** Called before the action, to put the toast away. */
  onAction?: () => void;
  /** True while the toast is animating out. */
  closing: boolean;
}

/**
 * The status pill at the bottom of the screen, under the board. It slides in
 * from its edge and fades out; error toasts also give a short shake once
 * they land.
 */
export function AppToast({ message, tone, action, onAction, closing }: AppToastProps) {
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    // Two frames so the pre-open styles paint before the transition starts.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);

  const open = entered && !closing;
  const shake = entered && tone === "error";

  return (
    <div
      className={`app-toast t-toast ${tone}${open ? " is-open" : ""}${shake ? " t-shake" : ""}${action ? " has-action" : ""}`}
      role={tone === "error" ? "alert" : "status"}
    >
      <span>{message.length > 140 ? message.slice(0, 140) + "…" : message}</span>
      {action && (
        <button
          type="button"
          className="app-toast-action"
          disabled={closing}
          onClick={() => {
            onAction?.();
            action.onClick();
          }}
        >
          {action.label}
        </button>
      )}
    </div>
  );
}

export default AppToast;
