import { Component, type ErrorInfo, type ReactNode } from "react";
import TileWord from "./TileWord";
import "./ErrorBoundary.css";

interface Props {
  children: ReactNode;
}

interface State {
  error: unknown;
  failed: boolean;
  where: string;
  copied: boolean;
  showDetails: boolean;
}

/** What a player sends us: no keys, names or game data. */
export function crashReport(error: unknown, where: string): string {
  const err = error instanceof Error ? error : new Error(String(error));
  const stack = err.stack?.includes(err.message)
    ? err.stack
    : `${err.name}: ${err.message}\n${err.stack ?? ""}`;
  return [
    `Words With Zaps ${import.meta.env.VITE_APP_VERSION ?? ""}`.trim(),
    typeof navigator === "undefined" ? "" : navigator.userAgent,
    stack.trim(),
    where.trim() && `In:\n${where.trim().split("\n").slice(0, 8).join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Shown instead of an empty page when the app crashes. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, failed: false, where: "", copied: false, showDetails: false };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error, failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error("[App] Crashed:", error);
    this.setState({ where: info.componentStack ?? "" });
  }

  private copy = async () => {
    try {
      await navigator.clipboard.writeText(crashReport(this.state.error, this.state.where));
      this.setState({ copied: true });
    } catch {
      // The text is on screen and can be selected.
    }
  };

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="crash" role="alert">
        <div className="crash-panel">
          <TileWord word="OOPS" />
          <h1 className="crash-title">Let&apos;s try that again</h1>
          <p className="crash-text">Your games are safe.</p>
          {this.state.showDetails && (
            <pre className="crash-details">
              {crashReport(this.state.error, this.state.where)}
            </pre>
          )}
          <div className="crash-actions">
            {this.state.showDetails ? (
              <button className="crash-btn" onClick={this.copy}>
                {this.state.copied ? "Copied" : "Copy error"}
              </button>
            ) : (
              <button className="crash-btn" onClick={() => this.setState({ showDetails: true })}>
                Show error
              </button>
            )}
            <button
              className="crash-btn crash-btn--primary"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
