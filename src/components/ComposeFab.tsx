import { TbPencil } from "react-icons/tb";
import "./ComposeFab.css";

/** Opens the note composer, for the announcer's key only. */
export default function ComposeFab({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="compose-fab"
      aria-label="New note"
      title="New note"
      onClick={onClick}
    >
      <TbPencil aria-hidden="true" />
    </button>
  );
}
