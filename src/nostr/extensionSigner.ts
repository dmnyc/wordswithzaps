import { NDKNip07Signer, type NDKUser } from "@nostr-dev-kit/ndk";

/**
 * NDK's extension signer remembers the first answer for good, so declining the
 * extension once blocked every signature until a reload. This one asks again
 * the next time something needs signing.
 */
export class ExtensionSigner extends NDKNip07Signer {
  /** It said no, or failed, the last time it was asked who's signed in. */
  declined = false;
  private asked: Promise<NDKUser> | undefined;

  constructor(
    /** The account on screen. Another account may not sign in its place. */
    private expected?: () => string | undefined,
    private onLateAnswer?: (pubkey: string) => void,
  ) {
    super();
  }

  async user(): Promise<NDKUser> {
    this.asked ??= this.ask();
    return this.asked;
  }

  private async ask(): Promise<NDKUser> {
    const again = this.declined;
    try {
      const user = await this.blockUntilReady();
      const expected = again ? this.expected?.() : undefined;
      if (expected && expected !== user.pubkey) {
        throw new Error("Your signer is on a different account.");
      }
      this.declined = false;
      if (again) this.onLateAnswer?.(user.pubkey);
      return user;
    } catch (err) {
      this.declined = true;
      this.asked = undefined;
      throw err;
    }
  }
}
