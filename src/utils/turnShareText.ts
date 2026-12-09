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
