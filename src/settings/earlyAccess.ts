/**
 * Prize tiles and Practice are live for testers only: players whose key is in
 * the site's nostr.json (see hooks/useListedKey.ts). Everyone else sees no
 * sign of them. Set this to false to open them to all players who aren't
 * anonymous.
 *
 * The app's code is public, so this keeps the features out of sight; it isn't
 * a lock. Nothing behind it needs one.
 */
export const EARLY_ACCESS: boolean = true;

/**
 * The one key that gets the note composer, for announcements from the app, and
 * the switch that resets computer wins, for testing.
 * Testers in nostr.json don't.
 */
export const ANNOUNCER_PUBKEY =
  "ee6ea13ab9fe5c4a68eaf9b1a34fe014a66b40117c50ee2a614f4cda959b6e74";
