/** In the page, instead of the `Buffer` of Node: the input guard reads what somebody hid as base64 or hexadecimal. */
export const Buffer = {
  from(data: string, encoding: "base64" | "hex"): { toString(): string } {
    const bytes =
      encoding === "hex"
        ? Uint8Array.from(data.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
        : Uint8Array.from(atob(data.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "").slice(0, Math.floor(data.replace(/=+$/, "").length / 4) * 4)), (char) => char.charCodeAt(0));
    return { toString: () => new TextDecoder().decode(bytes) };
  },
};
