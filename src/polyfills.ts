/**
 * Array.prototype.findLast, which our Nostr library uses, for browsers from
 * before 2022. The rest of what the app needs is older than that. Newer
 * syntax is handled by `build.target` in vite.config.ts.
 */
if (!("findLast" in Array.prototype)) {
  Object.defineProperty(Array.prototype, "findLast", {
    configurable: true,
    writable: true,
    value: function findLast<T>(
      this: T[],
      test: (value: T, index: number, array: T[]) => unknown,
      thisArg?: unknown,
    ): T | undefined {
      for (let i = this.length - 1; i >= 0; i--) {
        if (test.call(thisArg, this[i], i, this)) return this[i];
      }
      return undefined;
    },
  });
}

export {};
