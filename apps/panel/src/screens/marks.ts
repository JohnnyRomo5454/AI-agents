/** Where a quote is on a page, from the pieces of text that the PDF draws. */
export interface Mark {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A piece of text of pdf.js. Other items, such as marks of structure, have no `str`. */
export interface TextPiece {
  type?: string;
  str?: string;
  width?: number;
  height?: number;
  transform?: number[];
}

/** Without spaces nor case: a PDF splits words and lines wherever it wants. */
const plain = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

export function marksOf(pieces: readonly TextPiece[], quote: string, place: (transform: number[]) => number[], scale: number): Mark[] {
  const wanted = plain(quote);
  if (wanted === "") return [];
  let text = "";
  const owner: number[] = [];
  for (const [index, piece] of pieces.entries()) {
    const part = plain(piece.str ?? "");
    text += part;
    for (let count = 0; count < part.length; count++) owner.push(index);
  }
  const start = text.indexOf(wanted);
  if (start < 0) return [];
  const found = [...new Set(owner.slice(start, start + wanted.length))];
  return found.flatMap((index) => {
    const { transform, width = 0, height = 0 } = pieces[index] ?? {};
    if (transform === undefined || width === 0) return [];
    const [, , , , x = 0, y = 0] = place(transform);
    const tall = (height || Math.abs(transform[3] ?? 10)) * scale;
    return [{ x: x - 2, y: y - tall - 1, width: width * scale + 4, height: tall * 1.25 + 2 }];
  });
}
