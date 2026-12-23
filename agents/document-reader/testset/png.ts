/*
 * "Photos" of the test documents: their lines written with a font of dots, so a person, or a real model, can read
 * them. The text also travels inside the file, for the mock model, which cannot see.
 */
import { crc32, deflateSync } from "node:zlib";
import type { Picture } from "./pdf.ts";

/** Columns of 7 dots, five for each character: from the space to "[", and "]". */
const GLYPHS = [
  "0000000000 00005F0000 0007000700 147F147F14 242A7F2A12 2313086462 3649552250 0005030000 001C224100 0041221C00 082A1C2A08 08083E0808",
  "0050300000 0808080808 0060600000 2010080402 3E5149453E 00427F4000 4261514946 2141454B31 1814127F10 2745454539 3C4A494930 0171090503",
  "3649494936 064949291E 0036360000 0056360000 0008142241 1414141414 4122140800 0201510906 324979413E 7E1111117E 7F49494936 3E41414122",
  "7F4141221C 7F49494941 7F09090101 3E41415132 7F0808087F 00417F4100 2040413F01 7F08142241 7F40404040 7F0204027F 7F0408107F 3E4141413E",
  "7F09090906 3E4151215E 7F09192946 4649494931 01017F0101 3F4040403F 1F2040201F 7F2018207F 6314081463 0304780403 6151494543 00007F4141",
  "41417F0000",
].join(" ").split(" ");

function glyph(char: string): number[] {
  // Without accents and in capitals: it is a photo of a plain printer.
  const plain = char.normalize("NFD").charAt(0).toUpperCase();
  const code = (plain === "€" ? "E" : plain).charCodeAt(0);
  const bytes = GLYPHS[code <= 91 && code >= 32 ? code - 32 : code === 93 ? 60 : 0] ?? "";
  return Array.from({ length: 5 }, (_, column) => Number.parseInt(bytes.slice(column * 2, column * 2 + 2), 16) || 0);
}

export function picture(lines: readonly string[]): Picture {
  const width = 800;
  const height = Math.max(200, 40 + lines.length * 24);
  const pixels = new Uint8Array(width * height).fill(245);
  for (const [row, line] of lines.entries()) {
    for (const [position, char] of [...line].slice(0, 64).entries()) {
      for (const [column, bits] of glyph(char).entries()) {
        for (let dot = 0; dot < 7; dot++) {
          if (((bits >> dot) & 1) === 0) continue;
          const x = 20 + position * 12 + column * 2;
          const y = 20 + row * 24 + dot * 2;
          for (const offset of [0, 1, width, width + 1]) pixels[y * width + x + offset] = 30;
        }
      }
    }
  }
  return { width, height, pixels };
}

function chunk(type: string, data: Uint8Array): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
}

/** `reading` is what a person would read in it. */
export function png(lines: readonly string[], reading: string = lines.join("\n")): Uint8Array {
  const { width, height, pixels } = picture(lines);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const rows = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("tEXt", Buffer.from(`reading\0${Buffer.from(reading).toString("base64")}`, "latin1")),
      chunk("IDAT", deflateSync(rows)),
      chunk("IEND", new Uint8Array()),
    ]),
  );
}
