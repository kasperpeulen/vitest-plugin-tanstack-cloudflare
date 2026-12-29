const encoder = new TextEncoder();

// What TanStack's server renderer uses of it, to find the end of a script or
// of the page in the bytes that it streams.
export const Buffer = {
  from(text: unknown, encoding?: unknown): Uint8Array {
    if (typeof text !== "string" || encoding !== undefined) {
      throw new Error("vitest-plugin-tanstack-cloudflare: `Buffer.from` only takes a text here.");
    }
    return encoder.encode(text);
  },
  prototype: {
    indexOf(this: Uint8Array, bytes: Uint8Array, start: number): number {
      const last = this.length - bytes.length;
      let index = this.indexOf(bytes[0]!, start);
      while (index !== -1 && index <= last) {
        if (bytes.every((byte, offset) => this[index + offset] === byte)) return index;
        index = this.indexOf(bytes[0]!, index + 1);
      }
      return -1;
    },
  },
};
