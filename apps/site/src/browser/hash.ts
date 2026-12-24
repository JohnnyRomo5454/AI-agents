/**
 * In the page, instead of `node:crypto`. The engine only uses the hash to make keys that tell two requests apart,
 * and the page sends nothing anywhere, so a short hash that is not cryptographic is enough there.
 */
export function createHash(): { update(data: string): ReturnType<typeof createHash>; digest(): string } {
  const parts: string[] = [];
  const hash = {
    update(data: string) {
      parts.push(data);
      return hash;
    },
    digest(): string {
      const all = parts.join("");
      return Array.from({ length: 8 }, (_, seed) => {
        let value = 0x811c9dc5 ^ seed;
        for (let index = 0; index < all.length; index++) value = Math.imul(value ^ all.charCodeAt(index), 0x01000193);
        return (value >>> 0).toString(16).padStart(8, "0");
      }).join("");
    },
  };
  return hash;
}
