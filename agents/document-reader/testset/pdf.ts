/* A writer of the small PDFs that the tests need: text in places, pictures, hidden text, turned pages, a password. */
import { deflateSync } from "node:zlib";

export interface Picture {
  width: number;
  height: number;
  /** One byte of gray for each point. */
  pixels: Uint8Array;
}

export interface PdfText {
  x: number;
  /** From the bottom of the page. */
  y: number;
  text: string;
  size?: number;
  /** There, and seen by nobody. */
  isHidden?: boolean;
}

export interface PdfPage {
  texts: readonly PdfText[];
  picture?: Picture;
  rotate?: 90 | 180 | 270;
}

export interface PdfOptions {
  /** What a person would see in the pictures. Only the mock model reads it: see mock/reader.ts. */
  reading?: readonly string[];
  isLocked?: boolean;
}

/** WinAnsi has the accents of Spanish; the euro is the one character that is somewhere else. */
const encoded = (text: string): string =>
  [...text].map((char) => (char === "€" ? "\x80" : char)).join("").replace(/[\\()]/g, (char) => `\\${char}`);

export function pdf(pages: readonly PdfPage[], { reading, isLocked = false }: PdfOptions = {}): Uint8Array {
  const objects: Buffer[] = [];
  const add = (body: string | Buffer): number => objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, "latin1"));
  const stream = (dictionary: string, data: Buffer): Buffer => Buffer.concat([Buffer.from(`<< ${dictionary} /Length ${data.length} >>\nstream\n`, "latin1"), data, Buffer.from("\nendstream", "latin1")]);

  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const kids = pages.map(({ texts, picture, rotate }) => {
    let image = "";
    let resources = "/Font << /F1 3 0 R >>";
    if (picture !== undefined) {
      const { width, height, pixels } = picture;
      const id = add(stream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, deflateSync(pixels)));
      resources += ` /XObject << /Im ${id} 0 R >>`;
      image = "q 595 0 0 842 0 0 cm /Im Do Q\n";
    }
    const writing = texts.map(({ x, y, text, size = 10, isHidden = false }) => `BT /F1 ${size} Tf ${isHidden ? "3" : "0"} Tr ${x} ${y} Td (${encoded(text)}) Tj ET`).join("\n");
    const content = add(stream("", Buffer.from(image + writing, "latin1")));
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << ${resources} >> /Contents ${content} 0 R${rotate === undefined ? "" : ` /Rotate ${rotate}`} >>`);
  });
  objects[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(" ")}] /Count ${kids.length} >>`, "latin1");

  const header = `%PDF-1.7\n${reading === undefined ? "" : `%READING ${Buffer.from(JSON.stringify(reading)).toString("base64")}\n`}`;
  const chunks: Buffer[] = [Buffer.from(header, "latin1")];
  let at = chunks[0]?.length ?? 0;
  const offsets = objects.map((body, index) => {
    const object = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`, "latin1"), body, Buffer.from("\nendobj\n", "latin1")]);
    chunks.push(object);
    const offset = at;
    at += object.length;
    return offset;
  });
  // Keys that open nothing: a reader asks for the password.
  const lock = isLocked ? ` /ID [<00> <00>] /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <${"41".repeat(32)}> /U <${"42".repeat(32)}> >>` : "";
  const table = offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${lock} >>\nstartxref\n${at}\n%%EOF\n`, "latin1"));
  return new Uint8Array(Buffer.concat(chunks));
}
