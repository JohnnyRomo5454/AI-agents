import { strToU8, zipSync } from "fflate";

/** Small real files, written by hand: for the invented company of the demos, and for the tests. */

export interface PdfText {
  text: string;
  x: number;
  y: number;
  size?: number;
  /** Written and not drawn, as in the text layer of a scan. */
  isInvisible?: boolean;
}

export interface PdfPage {
  texts?: readonly PdfText[];
  /** A grey image over the whole page, as a scan. */
  hasImage?: boolean;
}

/** Letters of the font Helvetica that are not in ASCII, as the PDF writes them. */
const escape = (text: string): string =>
  [...text]
    .map((letter) => {
      const code = letter === "€" ? 0x80 : letter === "•" ? 0x95 : letter === "–" ? 0x96 : (letter.codePointAt(0) ?? 63);
      if (code > 255) throw new Error(`"${letter}" cannot be written in this PDF`);
      return code > 126 || "()\\".includes(letter) ? `\\${code.toString(8).padStart(3, "0")}` : letter;
    })
    .join("");

export function makePdf(pages: readonly PdfPage[], options: { trailer?: string } = {}): Uint8Array {
  const objects: string[] = [];
  const add = (body: string): number => objects.push(body);
  const stream = (dictionary: string, data: string): number => add(`<< ${dictionary} /Length ${data.length} >>\nstream\n${data}\nendstream`);

  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(""); // The list of pages: known at the end.
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const image = stream("/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8", "abcd");
  const numbers = pages.map(({ texts = [], hasImage = false }) => {
    const drawn = texts.map(({ text, x, y, size = 10, isInvisible = false }) => `BT ${isInvisible ? 3 : 0} Tr /F1 ${size} Tf ${x} ${y} Td (${escape(text)}) Tj ET`);
    const content = stream("", [...(hasImage ? ["q 612 0 0 792 0 0 cm /Im1 Do Q"] : []), ...drawn].join("\n"));
    return add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> /XObject << /Im1 ${image} 0 R >> >> >>`,
    );
  });
  objects[1] = `<< /Type /Pages /Kids [${numbers.map((number) => `${number} 0 R`).join(" ")}] /Count ${numbers.length} >>`;

  let file = "%PDF-1.4\n";
  const offsets = objects.map((body, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const start = file.length;
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${options.trailer ?? ""} >>\nstartxref\n${start}\n%%EOF\n`;
  return strToU8(file, true);
}

const xml = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export const paragraph = (text: string, properties = ""): string => `<w:p>${properties === "" ? "" : `<w:pPr>${properties}</w:pPr>`}<w:r><w:t xml:space="preserve">${xml(text)}</w:t></w:r></w:p>`;
export const heading = (text: string, level = 1): string => paragraph(text, `<w:pStyle w:val="Ttulo${level}"/>`);
export const item = (text: string): string => paragraph(text, '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>');
export const table = (rows: readonly (readonly string[])[]): string =>
  `<w:tbl>${rows.map((cells) => `<w:tr>${cells.map((cell) => `<w:tc>${paragraph(cell)}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`;

const NAMESPACE = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/** With the styles of a Word in Spanish, whose titles are called "Ttulo1". */
export function makeDocx(body: string): Uint8Array {
  const styles = [1, 2, 3].map((level) => `<w:style w:type="paragraph" w:styleId="Ttulo${level}"><w:name w:val="heading ${level}"/></w:style>`).join("");
  const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const type = "application/vnd.openxmlformats-officedocument.wordprocessingml";
  const files = {
    "[Content_Types].xml": `${header}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${type}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${type}.styles+xml"/></Types>`,
    "_rels/.rels": `${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `${header}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "word/document.xml": `${header}<w:document ${NAMESPACE}><w:body>${body}</w:body></w:document>`,
    "word/styles.xml": `${header}<w:styles ${NAMESPACE}>${styles}</w:styles>`,
  };
  // A fixed date, so the same content gives the same file.
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])), { mtime: new Date("2026-01-01T12:00:00") });
}
