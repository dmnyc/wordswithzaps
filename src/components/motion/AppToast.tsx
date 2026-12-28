import { useEffect, useState } from "react";

interface AppToastProps {
  message: string;
  tone: "success" | "error" | "info";
  /** True while the toast is animating out. */
  closing: boolean;
}

/**
 * The status pill at the bottom of the screen, under the board. It slides in
 * from its edge and fades out; error toasts also give a short shake once
 * they land.
 */
export function AppToast({ message, tone, closing }: AppToastProps) {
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
      className={`app-toast t-toast ${tone}${open ? " is-open" : ""}${shake ? " t-shake" : ""}`}
      role={tone === "error" ? "alert" : "status"}
    >
      {message.length > 140 ? message.slice(0, 140) + "…" : message}
    </div>
  );
}

export default AppToast;
