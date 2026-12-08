/** How long a copied secret key stays on the clipboard. */
export const SECRET_CLIPBOARD_MS = 60_000;

/**
 * Copies a secret (like an nsec) and clears it from the clipboard after a
 * minute, but only if the clipboard still holds it, so anything the user
 * copied since is left alone. Browsers that won't let the page read the
 * clipboard just keep it.
 */
export async function copySecret(secret: string): Promise<void> {
  await navigator.clipboard.writeText(secret);
  window.setTimeout(async () => {
    try {
      if ((await navigator.clipboard.readText()) === secret) {
        await navigator.clipboard.writeText("");
      }
    } catch {
      // No permission to read the clipboard: leave it.
    }
  }, SECRET_CLIPBOARD_MS);
}
