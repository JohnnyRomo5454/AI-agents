import { parseDocument } from "htmlparser2";
import { tidy, tidyLines, toTable, type Block, type ReadResult, type TableRow } from "./blocks.ts";

/** The little of the tree that the readers use. */
export interface Node {
  type: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: Node[];
}

export const parse = (text: string, xmlMode = false): Node[] => parseDocument(text, { xmlMode, decodeEntities: true }).children;

/** Code, controls and menus: nothing of what the business says. */
const SKIPPED = new Set("script style template noscript svg math canvas iframe object embed head nav button select textarea input dialog audio video".split(" "));
const BLOCKS = new Set(
  "address article aside blockquote body br caption center dd details div dl dt fieldset figcaption figure footer form header hr html legend li main ol p pre section summary table tr td th ul".split(" "),
);
const HEADING = /^h([1-6])$/;

const HIDING =
  /(?:^|[;\s])(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|opacity\s*:\s*0(?:\.0+)?\s*(?:;|!|$)|font-size\s*:\s*0|(?:left|top|text-indent|margin-left)\s*:\s*-\d{3,}|(?:max-)?(?:height|width)\s*:\s*0(?:px)?\s*(?:;|!|$))/i;

/** Classes and ids that the page itself hides, from its simple rules. */
function hiddenByStyles(nodes: readonly Node[]): (node: Node) => boolean {
  const names = new Set<string>();
  const visit = (list: readonly Node[]): void => {
    for (const { name, children = [] } of list) {
      if (name === "style") {
        const css = children.map(({ data = "" }) => data).join("").replace(/\/\*[\s\S]*?\*\//g, "");
        for (const [, selectors = "", rules = ""] of withoutConditions(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
          if (!HIDING.test(rules)) continue;
          for (const selector of selectors.split(",")) {
            const simple = /^\s*(?:[a-z][\w-]*)?([.#][\w-]+)\s*$/i.exec(selector)?.[1];
            if (simple !== undefined) names.add(simple);
          }
        }
      } else visit(children);
    }
  };
  visit(nodes);
  return ({ attribs = {} }) => names.has(`#${attribs.id ?? ""}`) || (attribs.class ?? "").split(/\s+/).some((name) => names.has(`.${name}`));
}

/** What is hidden only on paper or on a small screen is visible. */
function withoutConditions(css: string): string {
  let result = "";
  let depth = 0;
  let skipFrom = -1;
  for (let index = 0; index < css.length; index++) {
    const letter = css[index];
    if (skipFrom < 0 && letter === "@") skipFrom = depth;
    if (letter === "{") depth++;
    if (letter === "}") depth--;
    if (skipFrom < 0) result += letter;
    else if ((letter === "}" || letter === ";") && depth <= skipFrom) skipFrom = -1;
  }
  return result;
}

export function readHtml(html: string): ReadResult {
  const nodes = parse(html);
  const byStyles = hiddenByStyles(nodes);
  const blocks: Block[] = [];
  let hiddenChars = 0;
  let line = "";

  const isHidden = (node: Node): boolean => {
    const { attribs = {} } = node;
    return "hidden" in attribs || attribs["aria-hidden"] === "true" || HIDING.test(attribs.style ?? "") || byStyles(node);
  };
  /** Everything visible inside, in one text. */
  const textIn = (list: readonly Node[]): string =>
    list
      .map((node) => {
        if (node.type === "text") return node.data ?? "";
        if (node.name === undefined || SKIPPED.has(node.name)) return "";
        if (isHidden(node)) {
          hiddenChars += rawText(node).length;
          return "";
        }
        const inside = textIn(node.children ?? []);
        return node.name === "br" ? "\n" : BLOCKS.has(node.name) ? `\n${inside}\n` : inside;
      })
      .join("");
  const flush = (): void => {
    const text = tidy(line);
    line = "";
    if (text !== "") blocks.push({ type: "text", text });
  };

  const visit = (list: readonly Node[]): void => {
    for (const node of list) {
      if (node.type === "text") {
        line += node.data ?? "";
        continue;
      }
      const { name, children = [] } = node;
      if (name === undefined || SKIPPED.has(name)) continue;
      if (isHidden(node)) {
        hiddenChars += rawText(node).length;
        continue;
      }
      const level = HEADING.exec(name)?.[1];
      if (level !== undefined) {
        flush();
        const text = tidy(textIn(children));
        if (text !== "") blocks.push({ type: "heading", level: Number(level), text });
      } else if (name === "table" && !isLayout(node)) {
        flush();
        const table = toTable(...rowsOf(node, textIn, isHidden));
        if (table !== undefined) blocks.push(table);
      } else if ((name === "ul" || name === "ol") && !contains(node, STRUCTURE)) {
        flush();
        const items = children.filter((child) => child.name === "li" && !isHidden(child)).map((child) => tidyLines(textIn(child.children ?? [])).replaceAll("\n", "; "));
        const filled = items.filter((item) => item !== "");
        if (filled.length > 0) blocks.push({ type: "list", items: filled });
      } else if (BLOCKS.has(name)) {
        flush();
        visit(children);
        flush();
      } else visit(children);
    }
  };
  visit(nodes);
  flush();
  return { blocks, warnings: hiddenChars > 0 ? [`Some text is hidden on the page and was left out (${hiddenChars} characters)`] : [] };
}

const rawText = ({ data, name, children = [] }: Node): string => (name !== undefined && SKIPPED.has(name) ? "" : name === undefined ? (data ?? "").trim() : children.map(rawText).join(""));

const STRUCTURE = new Set(["table", "h1", "h2", "h3", "h4", "h5", "h6"]);

function contains(node: Node, names: ReadonlySet<string>): boolean {
  return (node.children ?? []).some((child) => (child.name !== undefined && names.has(child.name)) || contains(child, names));
}

const cellsIn = (row: Node): Node[] => (row.children ?? []).filter(({ name }) => name === "td" || name === "th");

function rowsIn(table: Node): Node[] {
  return (table.children ?? []).flatMap((child) => (child.name === "tr" ? [child] : /^t(?:head|body|foot)$/.test(child.name ?? "") ? rowsIn(child) : []));
}

/** Old pages place everything with tables. */
const isLayout = (table: Node): boolean => contains(table, STRUCTURE) || rowsIn(table).every((row) => cellsIn(row).length <= 1);

const MAX_SPAN = 200;

/** A cell that takes several rows or columns is repeated in each one, so every row can be read alone. */
export function spread(rows: readonly (readonly { text: string; columns: number; rows: number }[])[]): string[][] {
  const result: string[][] = rows.map(() => []);
  rows.forEach((cells, index) => {
    let column = 0;
    for (const { text, columns, rows: height } of cells) {
      while (result[index]?.[column] !== undefined) column++;
      for (let y = 0; y < Math.min(height, MAX_SPAN); y++) {
        for (let x = 0; x < Math.min(columns, MAX_SPAN); x++) {
          const row = result[index + y];
          // The first one keeps the text. In the other columns it would look like more data.
          if (row !== undefined) row[column + x] = x === 0 ? text : "";
        }
      }
      column += Math.min(columns, MAX_SPAN);
    }
  });
  return result.map((row) => Array.from(row, (cell) => cell ?? ""));
}

function rowsOf(table: Node, textIn: (nodes: readonly Node[]) => string, isHidden: (node: Node) => boolean): [TableRow[], boolean | undefined] {
  const rows = rowsIn(table).filter((row) => !isHidden(row));
  const span = (value: string | undefined): number => Math.max(1, Number.parseInt(value ?? "1", 10) || 1);
  const cells = rows.map((row) =>
    cellsIn(row).map((cell) => ({
      text: isHidden(cell) ? "" : textIn(cell.children ?? []),
      columns: span(cell.attribs?.colspan),
      rows: span(cell.attribs?.rowspan),
    })),
  );
  const [first] = rows;
  const hasTitles = first !== undefined && cellsIn(first).length > 1 && cellsIn(first).every(({ name }) => name === "th");
  return [spread(cells).map((row) => ({ cells: row })), hasTitles ? true : undefined];
}
