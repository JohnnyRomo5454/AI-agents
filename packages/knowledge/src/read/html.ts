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

/** Too small to be read: "0", "0px", "1px", "0.05em". A plain "0.9em" is not. */
function isTiny(value: string, below = 0.1): boolean {
  const [, amount, unit = ""] = /^(-?[\d.]+)(px|pt|em|rem|%|vw|vh)?$/.exec(value) ?? [];
  if (amount === undefined) return false;
  const size = Number(amount);
  return unit === "px" || unit === "pt" ? size <= 2 : unit === "%" ? size <= 5 : size <= below;
}
const isFarAway = (value: string): boolean => /^-\d{3,}/.test(value);

const WHITE = /^(?:white|#fff(?:f{3})?|rgb\(255,\s*255,\s*255\))$/;
/** The background can also carry an image or a gradient, and then nobody knows. */
const colorOf = (value = ""): string => (WHITE.test(value) ? "white" : value);

/** Whether the rules of a style leave the text where nobody reads it. */
function hides(style: string): boolean {
  const rules = new Map(
    style.split(";").map((rule) => {
      const [name = "", ...value] = rule.split(":");
      return [name.trim().toLowerCase(), value.join(":").replace(/!\s*important/i, "").trim().toLowerCase()] as const;
    }),
  );
  const get = (name: string): string => rules.get(name) ?? "";
  const color = colorOf(get("color"));
  return (
    get("display") === "none" ||
    /^(?:hidden|collapse)$/.test(get("visibility")) ||
    isTiny(get("opacity"), 0.05) ||
    isTiny(get("font-size")) ||
    ["height", "width", "max-height", "max-width"].some((name) => isTiny(get(name), 0)) ||
    ["left", "top", "text-indent", "margin-left"].some((name) => isFarAway(get(name))) ||
    /^rect\((?:0|1px)/.test(get("clip")) ||
    /^(?:inset\((?:[5-9]\d|100)%|circle\(0)/.test(get("clip-path")) ||
    /scale(?:x|y|3d)?\(0(?:\.0+)?[,)]/.test(get("transform")) ||
    color === "transparent" ||
    /^rgba\(.*,\s*0(?:\.0+)?\)$/.test(color) ||
    (color !== "" && (color === colorOf(get("background")) || color === colorOf(get("background-color"))))
  );
}

/** Classes and ids that the page itself hides, from its simple rules. */
function hiddenByStyles(nodes: readonly Node[]): (node: Node) => boolean {
  const names = new Set<string>();
  const visit = (list: readonly Node[]): void => {
    for (const { name, children = [] } of list) {
      if (name === "style") {
        const css = children.map(({ data = "" }) => data).join("").replace(/\/\*[\s\S]*?\*\//g, "");
        for (const [, selectors = "", rules = ""] of withoutConditions(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
          if (!hides(rules)) continue;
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
    return "hidden" in attribs || attribs["aria-hidden"] === "true" || hides(attribs.style ?? "") || byStyles(node);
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
