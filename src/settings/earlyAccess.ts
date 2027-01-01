/**
 * Prize tiles, computer play, sounds and the 2.0 look are open to everyone
 * since 2.0. While this was true, only players whose key is in the site's
 * nostr.json saw them (see hooks/useListedKey.ts). Prize tiles and computer
 * play stay closed to anonymous players either way.
 */
export const EARLY_ACCESS: boolean = false;

/**
 * The one key that gets the note composer, for announcements from the app, and
 * the switch that resets computer wins, for testing.
 * Other players in nostr.json don't.
 */
export const ANNOUNCER_PUBKEY =
  "ee6ea13ab9fe5c4a68eaf9b1a34fe014a66b40117c50ee2a614f4cda959b6e74";
