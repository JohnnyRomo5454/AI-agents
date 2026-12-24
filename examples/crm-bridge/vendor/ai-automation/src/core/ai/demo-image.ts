/**
 * The mock AI cannot see. Demo pictures carry their own words in a PNG text chunk, and only that is "read".
 * A real adapter sends the pixels to a model that can see.
 */
import type { ImageInput } from "./types.ts";

export const DEMO_IMAGE_KEYWORD = "demo-ocr";

const PNG_SIGNATURE = 8;

/** Empty for anything that is not a demo PNG: the mock then finds nothing, as it should. */
export function demoImageText(image: ImageInput): string {
  if (image.mediaType !== "image/png") return "";
  const data = Buffer.from(image.base64, "base64");
  let offset = PNG_SIGNATURE;
  while (offset + 8 <= data.length) {
    const length = data.readUInt32BE(offset);
    const type = data.toString("latin1", offset + 4, offset + 8);
    if (type === "tEXt") {
      const [keyword, value] = data.toString("latin1", offset + 8, offset + 8 + length).split("\0");
      if (keyword === DEMO_IMAGE_KEYWORD && value !== undefined) return Buffer.from(value, "base64").toString("utf8");
    }
    // Length, type, data and checksum.
    offset += 12 + length;
  }
  return "";
}
