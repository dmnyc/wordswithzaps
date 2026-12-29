import type { CSSProperties } from "react";
import { LETTER_VALUES } from "../engine/constants";
import "./Tile.css";
import "./TileWord.css";

/**
 * A word in tiles, for decoration: a little tumbled, or straight and gold with
 * a shine crossing the word. Not <Tile>, so it still draws on the crash screen.
 */
export default function TileWord({ word, shiny = false }: { word: string; shiny?: boolean }) {
  return (
    <div
      className={`tile-word${shiny ? " shiny" : ""}`}
      style={{ "--letters": word.length } as CSSProperties}
      aria-hidden="true"
    >
      {[...word].map((letter, i) => (
        <span key={i} className="tile placed" style={{ "--at": i } as CSSProperties}>
          <span className="tile-letter">{letter}</span>
          <span className="tile-value">{LETTER_VALUES[letter]}</span>
        </span>
      ))}
    </div>
  );
}
