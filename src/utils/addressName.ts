const MAX = 24;

/** Text as a @breez.tips name: plain lowercase letters and digits. */
export function toAddressName(text: string): string {
  return text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, MAX);
}

/**
 * Names to try for a new address, best first: the names a player goes by,
 * variations of those, then the one we'd make up for them.
 */
export function addressNameIdeas(names: unknown[], madeUp: string): string[] {
  const usable = (list: unknown[]) =>
    list
      .filter((name): name is string => typeof name === "string")
      .map(toAddressName)
      .filter((name) => name.length >= 3);
  const own = usable(names);
  const base = own[0];
  const spares = base ? [`${base}zaps`, `${base}21`, `${base}wwz`] : [];
  return [...new Set([...own, ...spares, ...usable([madeUp])])];
}
