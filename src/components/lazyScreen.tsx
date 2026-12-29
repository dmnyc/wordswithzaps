import { lazy, useEffect, useState, type ComponentType, type LazyExoticComponent } from "react";
import { checkUpdateNow } from "../stores/updateStore";
import Modal from "./Modal";
import TileWord from "./TileWord";
import "./lazyScreen.css";

/**
 * Shown in place of a screen whose file didn't load. Usually a newer version
 * went live while the page was open, which takes the old files away.
 */
function LoadFailed({ onClose }: { onClose: () => void }) {
  // null while it's still asking which it was.
  const [updated, setUpdated] = useState<boolean | null>(null);
  useEffect(() => {
    let gone = false;
    void checkUpdateNow().then((version) => !gone && setUpdated(version !== null));
    return () => {
      gone = true;
    };
  }, []);

  if (updated === null) return null;
  return (
    <Modal
      open
      title={updated ? "There's a new version" : "That didn't load"}
      onClose={onClose}
      footer={
        <div className="wwz-modal-actions">
          <button className="wwz-modal-btn" type="button" onClick={onClose}>
            Not now
          </button>
          <button
            className="wwz-modal-btn primary"
            type="button"
            onClick={() => window.location.reload()}
          >
            {updated ? "Update" : "Reload"}
          </button>
        </div>
      }
    >
      <div className="load-failed">
        <TileWord word={updated ? "NEW" : "OOPS"} shiny={updated} />
        <p>{updated ? "Update to open this." : "Check your connection."}</p>
      </div>
    </Modal>
  );
}

/**
 * `lazy` for a screen with an `onClose`. If its file can't be loaded, a small
 * dialog says so and the rest of the app keeps going. Only a reload tries
 * again: a second import can come back without its styles.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- as React's own lazy()
export function lazyScreen<T extends ComponentType<any>>(
  load: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(() =>
    load().catch((err) => {
      console.warn("[App] A screen didn't load:", err);
      return { default: LoadFailed as unknown as T };
    }),
  );
}
