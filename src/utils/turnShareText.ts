import { PUBLIC_APP_ORIGIN } from "./shareUrl";

/**
 * The text of a turn post in the game thread. The turn editor previews this
 * exact text and the same text is signed, so the two can never drift apart.
 */
export interface TurnShareSummary {
  word: string;
  points: number;
  isFirstMove: boolean;
  kind: "move" | "skip";
  skipReason?: "pass" | "swap";
}

export function buildTurnShareText(
  summary: TurnShareSummary,
  options: { opponentNpub?: string; opponentLabel?: string; gameLink: string },
): string {
  const { opponentNpub, opponentLabel, gameLink } = options;
  const mention = opponentNpub ? `nostr:${opponentNpub}` : "";
  const word = summary.word || "Your move";
  const points = summary.points;
  const pointsLabel = `${points} point${points === 1 ? "" : "s"}`;

  if (summary.isFirstMove) {
    const target = mention || (opponentLabel ? `@${opponentLabel}` : "you");
    const action =
      summary.kind === "skip"
        ? summary.skipReason === "swap"
          ? "I swapped my tiles, you move first!"
          : "I passed, you move first!"
        : `I just played ${word} for ${pointsLabel}.`;
    return `I'm challenging ${target} to play #WordsWithZaps.\n\n${action}\n\nJoin or start a new game here:\n\n${gameLink}`;
  }
  if (summary.kind === "skip") {
    const action = summary.skipReason === "swap" ? "swapped tiles" : "passed my turn";
    const turnLine = mention ? `Over to you, ${mention}!` : "Over to you!";
    return `I just ${action} in #WordsWithZaps.\n\n${turnLine}\n\n${gameLink}`;
  }
  const turnLine = mention ? `It's your turn, ${mention}!` : "It's your turn!";
  return `I just played ${word} for ${pointsLabel} in #WordsWithZaps.\n\n${turnLine}\n\n${gameLink}`;
}

/**
 * Concise default memo attached to a turn zap (kind 9734 content / LNURL comment).
 * Kept short so Lightning wallets and Nostr notifications show the move clearly.
 */
export function buildTurnZapMessage(summary: TurnShareSummary): string {
  const word = summary.word || "a move";
  const points = summary.points;
  const pointsLabel = `${points} point${points === 1 ? "" : "s"}`;

  if (summary.isFirstMove) {
    if (summary.kind === "skip") {
      return summary.skipReason === "swap"
        ? "Challenged you to #WordsWithZaps! Swapped tiles — you move first."
        : "Challenged you to #WordsWithZaps! Passed — you move first.";
    }
    return `Challenged you to #WordsWithZaps! Played ${word} for ${pointsLabel}.`;
  }
  if (summary.kind === "skip") {
    return summary.skipReason === "swap"
      ? "Swapped tiles in #WordsWithZaps — over to you!"
      : "Passed my turn in #WordsWithZaps — over to you!";
  }
  return `Played ${word} for ${pointsLabel} in #WordsWithZaps — your turn!`;
}

/**
 * Combine an editable zap memo with the game link on a single line, so
 * clients that show zap comments can open the game. The link goes last so a
 * wallet that shortens zap comments cuts it first. Falls back to the site
 * URL when there is no game link.
 */
export function formatTurnZapComment(
  message: string,
  gameLink: string = PUBLIC_APP_ORIGIN,
): string {
  const trimmed = message.replace(/\s+/g, " ").trim();
  const link = gameLink.trim();
  if (!trimmed) return link;
  if (!link || trimmed.includes(link)) return trimmed;
  return `${trimmed} ${link}`;
}

/**
 * Short default zap memo when a zap attaches to the opponent's note in the
 * same game thread where we are already posting our full move. Callers still
 * pass it through formatTurnZapComment so the game link rides along.
 */
export function buildThreadReplyZapComment(
  kind: "move" | "skip" = "move",
): string {
  return kind === "skip"
    ? "Over to you in #WordsWithZaps!"
    : "Your turn in #WordsWithZaps!";
}
