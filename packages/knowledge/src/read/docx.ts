import { unzipSync } from "fflate";
import { tidy, tidyLines, toTable, unreadable, type Block, type ReadResult } from "./blocks.ts";
import { parse, spread, type Node } from "./html.ts";

const MAX_XML_BYTES = 50_000_000;
const PARTS = new Set(["word/document.xml", "word/styles.xml"]);

function openParts(content: Uint8Array): Record<string, Uint8Array> {
  // An encrypted .docx and an old .doc are both this other kind of file.
  if (content[0] === 0xd0 && content[1] === 0xcf) throw unreadable("The document has a password, or it is an old .doc. Save it as .docx without a password");
  let total = 0;
  try {
    return unzipSync(content, {
      filter: ({ name, originalSize }) => {
        if (!PARTS.has(name)) return false;
        // Checked before opening it: a few kilobytes can hold gigabytes.
        total += originalSize;
        if (total > MAX_XML_BYTES) throw unreadable("The document is too big once it is opened");
        return true;
      },
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AppError") throw error;
    throw unreadable("The file is damaged, or it is not a .docx");
  }
}

const childrenOf = (node: Node | undefined, name: string): Node[] => (node?.children ?? []).filter((child) => child.name === name);
const child = (node: Node | undefined, ...path: string[]): Node | undefined => path.reduce<Node | undefined>((at, name) => childrenOf(at, name)[0], node);
const valueOf = (node: Node | undefined): string | undefined => node?.attribs?.["w:val"];
/** `<w:vanish/>` and `<w:vanish w:val="true"/>` are on. */
const isOn = (node: Node | undefined): boolean => node !== undefined && !["0", "false", "none"].includes(valueOf(node) ?? "1");

interface Style {
  level?: number;
  isHidden: boolean;
}

/** Word translates the names of the styles, so the id of "heading 1" can be "Ttulo1". */
function stylesOf(xml: string): Map<string, Style> {
  const root = parse(xml, true).find(({ name }) => name === "w:styles");
  return new Map(
    childrenOf(root, "w:style").map((style) => {
      const named = /^heading ([1-9])$/i.exec(valueOf(child(style, "w:name")) ?? "")?.[1] ?? (valueOf(child(style, "w:name")) === "Title" ? "1" : undefined);
      const outline = valueOf(child(style, "w:pPr", "w:outlineLvl"));
      const level = named !== undefined ? Number(named) : outline !== undefined && Number(outline) < 9 ? Number(outline) + 1 : undefined;
      return [style.attribs?.["w:styleId"] ?? "", { ...(level === undefined ? {} : { level }), isHidden: isOn(child(style, "w:rPr", "w:vanish")) }];
    }),
  );
}

/** Deleted with track changes, instructions of the fields, and the copy for old versions of Word. */
const SKIPPED = new Set(["w:del", "w:moveFrom", "w:instrText", "w:delText", "mc:Fallback", "w:pPr", "w:rPr"]);

export function readDocx(content: Uint8Array): ReadResult {
  const parts = openParts(content);
  const [document, stylesXml] = [parts["word/document.xml"], parts["word/styles.xml"]];
  if (document === undefined) throw unreadable("The file is damaged, or it is not a .docx");
  const text = new TextDecoder();
  const styles = stylesXml === undefined ? new Map<string, Style>() : stylesOf(text.decode(stylesXml));
  const body = child({ type: "root", children: parse(text.decode(document), true) }, "w:document", "w:body");
  let hiddenChars = 0;

  const isHidden = (run: Node): boolean =>
    isOn(child(run, "w:rPr", "w:vanish")) || (styles.get(valueOf(child(run, "w:rPr", "w:rStyle")) ?? "")?.isHidden ?? false);

  const textIn = ({ name, data, children = [] }: Node): string => {
    if (name === undefined || SKIPPED.has(name)) return "";
    if (name === "w:t") return children.map((one) => one.data ?? "").join("");
    if (name === "w:br" || name === "w:cr") return "\n";
    if (name === "w:tab") return " ";
    if (name === "w:noBreakHyphen") return "-";
    const inside = children.map(textIn).join("") + (data ?? "");
    if (name === "w:r" && isHidden({ type: "tag", name, children })) {
      hiddenChars += inside.trim().length;
      return "";
    }
    return name === "w:p" ? `${inside}\n` : inside;
  };

  const blocks: Block[] = [];
  const visit = (nodes: readonly Node[]): void => {
    for (const node of nodes) {
      if (node.name === "w:p") addParagraph(node);
      else if (node.name === "w:tbl") addTable(node);
      else if (node.name !== undefined && !SKIPPED.has(node.name)) visit(node.children ?? []);
    }
  };

  const addParagraph = (node: Node): void => {
    const properties = child(node, "w:pPr");
    const style = styles.get(valueOf(child(properties, "w:pStyle")) ?? "");
    const lines = tidyLines(textIn(node));
    if (lines === "") return;
    const outline = valueOf(child(properties, "w:outlineLvl"));
    const level = outline !== undefined && Number(outline) < 9 ? Number(outline) + 1 : style?.level;
    const last = blocks.at(-1);
    if (level !== undefined) blocks.push({ type: "heading", level, text: tidy(lines) });
    else if (child(properties, "w:numPr") === undefined) blocks.push({ type: "text", text: lines });
    else if (last?.type === "list") last.items.push(tidy(lines));
    else blocks.push({ type: "list", items: [tidy(lines)] });
  };

  const addTable = (node: Node): void => {
    const rows = rowsIn(node);
    const cells = rows.map((row) =>
      cellsIn(row).map((cell) => {
        const merge = child(cell, "w:tcPr", "w:vMerge");
        return {
          text: tidy(textIn(cell)),
          columns: Math.max(1, Number(valueOf(child(cell, "w:tcPr", "w:gridSpan")) ?? 1) || 1),
          rows: 1,
          goesOn: merge !== undefined && valueOf(merge) !== "restart",
        };
      }),
    );
    // A cell with nothing else around is a frame, not a table.
    if (cells.every((row) => row.length <= 1)) return visit(rows.flatMap(cellsIn).flatMap(({ children = [] }) => children));
    const grid = spread(cells);
    cells.forEach((row, y) => {
      let column = 0;
      for (const { goesOn, columns } of row) {
        const [line, above] = [grid[y], grid[y - 1]];
        if (goesOn && line !== undefined && above !== undefined) line[column] = above[column] ?? "";
        column += columns;
      }
    });
    const hasTitles = isOn(child(rows[0], "w:trPr", "w:tblHeader")) ? true : undefined;
    const table = toTable(grid.map((row) => ({ cells: row })), hasTitles);
    if (table !== undefined) blocks.push(table);
  };

  visit(body?.children ?? []);
  return { blocks, warnings: hiddenChars > 0 ? [`The document has hidden text that was left out (${hiddenChars} characters)`] : [] };
}

/** Word can wrap rows and cells in other elements. */
const inside = (name: string) => {
  const find = (node: Node): Node[] =>
    (node.children ?? []).flatMap((one) => (one.name === name ? [one] : one.name === "w:sdt" || one.name === "w:sdtContent" || one.name === "w:ins" ? find(one) : []));
  return find;
};
const rowsIn = inside("w:tr");
const cellsIn = inside("w:tc");
