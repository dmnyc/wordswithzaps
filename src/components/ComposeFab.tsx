import { TbPencil } from "react-icons/tb";
import { useNoteDrafts } from "../hooks/useNoteDrafts";
import "./ComposeFab.css";

/** Opens the note composer, for the announcer's key only. */
export default function ComposeFab({ pubkey, onClick }: { pubkey: string; onClick: () => void }) {
  const drafts = useNoteDrafts(pubkey).length;
  const label = drafts ? `New note, ${drafts} saved draft${drafts === 1 ? "" : "s"}` : "New note";
  return (
    <button
      type="button"
      className="compose-fab"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <TbPencil aria-hidden="true" />
      {drafts > 0 && (
        <span className="compose-fab-count" aria-hidden="true">
          {drafts}
        </span>
      )}
    </button>
  );
}
