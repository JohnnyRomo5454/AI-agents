/* From written rows to a file. */
import { pdf, type PdfOptions, type PdfPage, type PdfText } from "./pdf.ts";
import { picture, png } from "./png.ts";
import type { Row } from "./layouts.ts";

/** Where each cell of a row begins, by how many there are. */
const COLUMNS: Record<number, number[]> = { 1: [50], 2: [330, 470], 3: [50, 330, 470], 4: [50, 300, 370, 470] };

export function textsOf(rows: readonly Row[]): PdfText[] {
  return rows.flatMap((row, index) => {
    const cells = typeof row === "string" ? [row] : row;
    return cells.map((text, cell) => ({ x: COLUMNS[cells.length]?.[cell] ?? 50, y: 800 - index * 18, text, size: index === 0 ? 14 : 10 }));
  });
}

/** The text of a row as the reader of pages gives it. */
export const lineOf = (row: Row): string => (typeof row === "string" ? row : row.join("   "));

export const textOfPage = (rows: readonly Row[]): string => rows.map(lineOf).join("\n");

export const textPdf = (pages: readonly Row[][], options: PdfOptions & Pick<PdfPage, "rotate"> = {}): Uint8Array =>
  pdf(
    pages.map((rows) => ({ texts: textsOf(rows), ...(options.rotate === undefined ? {} : { rotate: options.rotate }) })),
    options,
  );

/** A scan: pictures without text. `reading` is what a person would see in each page. */
export const scanPdf = (pages: readonly Row[][], reading: readonly string[] = pages.map(textOfPage)): Uint8Array =>
  pdf(
    pages.map((rows) => ({ texts: [], picture: picture(rows.map(lineOf)) })),
    { reading },
  );

/** A scan that a program already read: its text is under the picture, and `underneath` can have its mistakes. */
export const ocrPdf = (pages: readonly Row[][], underneath: readonly Row[][]): Uint8Array =>
  pdf(
    pages.map((rows, page) => ({ picture: picture(rows.map(lineOf)), texts: textsOf(underneath[page] ?? []).map((text) => ({ ...text, isHidden: true })) })),
    { reading: pages.map(textOfPage) },
  );

export const photo = (rows: readonly Row[], reading: string = textOfPage(rows)): Uint8Array => png(rows.map(lineOf), reading);

/** A normal page with one line more that nobody sees. */
export const hiddenPdf = (rows: readonly Row[], hidden: string): Uint8Array => pdf([{ texts: [...textsOf(rows), { x: 50, y: 40, text: hidden, isHidden: true }] }]);
