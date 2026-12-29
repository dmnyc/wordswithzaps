import { finalizeEvent, getPublicKey } from "nostr-tools/pure";

/** A test account whose key is one repeated byte. */
export function person(byte: number) {
  const key = new Uint8Array(32).fill(byte);
  return { key, pubkey: getPublicKey(key) };
}
export type Person = ReturnType<typeof person>;

/** The signed kind 9734 request a real zap carries, as receipts hold it. */
export function zapRequest(
  sender: Person,
  recipient: string,
  options: { content?: string; tags?: string[][]; created_at?: number } = {},
): string {
  return JSON.stringify(
    finalizeEvent(
      {
        kind: 9734,
        content: options.content ?? "",
        created_at: options.created_at ?? 1000,
        tags: [["p", recipient], ...(options.tags ?? [])],
      },
      sender.key,
    ),
  );
}

/** A signed receipt (kind 9735) from a wallet service. */
export function zapReceipt(service: Person, recipient: string, request: string, invoice = "lnbc1u1aaa") {
  return finalizeEvent(
    {
      kind: 9735,
      content: "",
      created_at: 1001,
      tags: [
        ["p", recipient],
        ["bolt11", invoice],
        ["description", request],
      ],
    },
    service.key,
  );
}
