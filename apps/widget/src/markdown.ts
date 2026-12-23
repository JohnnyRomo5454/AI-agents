/**
 * The few parts of Markdown that an answer uses, as data and never as HTML: whatever a model or a document writes, the
 * browser receives text. A link is only a link when it goes to a web page, an email or a phone.
 */
export type Inline =
  | { type: "text"; text: string }
  | { type: "strong" | "em"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; children: Inline[] }
  | { type: "cite"; number: number };

export type Block =
  | { type: "paragraph" | "heading"; lines: Inline[][] }
  | { type: "list"; ordered: boolean; start: number; items: Inline[][] }
  | { type: "code"; text: string };

const SAFE = new Set(["http:", "https:", "mailto:", "tel:"]);

/** Undefined when it must not be a link: another protocol, one that is hidden with control characters, or a relative one. */
export function safeHref(address: string): string | undefined {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    return undefined;
  }
  // "https://bank.test@other.test" shows one site and goes to another.
  return SAFE.has(url.protocol) && url.username === "" && url.password === "" ? url.href : undefined;
}

const INLINE =
  /`(?<code>[^`\n]{1,1000})`|\[(?<cite>\d{1,4})\](?!\()|!?\[(?<label>[^\]\n]{0,300})\]\((?<address>[^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+"[^"\n]*")?\)|(?<url>https?:\/\/[^\s<>"'`[\]]+)|\*\*(?<strong>(?=\S)[^\n]{1,1000}?(?<=\S))\*\*|(?<![\p{L}\d*])\*(?<em>(?=[^\s*])[^*\n]{1,1000}?(?<=\S))\*(?![\p{L}\d*])/u;

function readInline(text: string, depth = 0): Inline[] {
  const parts: Inline[] = [];
  const say = (piece: string): void => {
    const last = parts.at(-1);
    if (piece === "") return;
    if (last?.type === "text") last.text += piece;
    else parts.push({ type: "text", text: piece });
  };
  let rest = text;
  while (rest !== "") {
    // Nobody writes four levels. Somebody who wants to block the page does.
    const found = depth > 3 ? null : INLINE.exec(rest);
    if (found === null) {
      say(rest);
      break;
    }
    say(rest.slice(0, found.index));
    let used = found[0];
    const { code, cite, label, address, url, strong, em } = found.groups ?? {};
    if (code !== undefined) parts.push({ type: "code", text: code });
    else if (cite !== undefined) parts.push({ type: "cite", number: Number(cite) });
    else if (label !== undefined) {
      const href = safeHref(address ?? "");
      // An image would tell another server who is reading, so it is a link too.
      if (href === undefined) readInline(label, depth + 1).forEach((part) => (part.type === "text" ? say(part.text) : parts.push(part)));
      else parts.push({ type: "link", href, children: label === "" ? [{ type: "text", text: href }] : [{ type: "text", text: label }] });
    } else if (url !== undefined) {
      // The point that ends the sentence is not part of the address.
      used = url.replace(/[.,;:!?)*_]+$/, "");
      const href = safeHref(used);
      if (href === undefined) say(used);
      else parts.push({ type: "link", href, children: [{ type: "text", text: used }] });
    } else if (strong !== undefined) parts.push({ type: "strong", children: readInline(strong, depth + 1) });
    else if (em !== undefined) parts.push({ type: "em", children: readInline(em, depth + 1) });
    rest = rest.slice(found.index + used.length);
  }
  return parts;
}

const BULLET = /^\s{0,8}[-*•+]\s+(.*)$/;
const NUMBERED = /^\s{0,8}(\d{1,4})[.)]\s+(.*)$/;
const HEADING = /^#{1,6}\s+(.*?)\s*#*$/;
const FENCE = /^\s{0,3}```/;

export function readMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  /** The paragraph or the list that the next line may continue. */
  let open: Block | undefined;
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (FENCE.test(line)) {
      const code: string[] = [];
      while (++index < lines.length && !FENCE.test(lines[index] ?? "")) code.push(lines[index] ?? "");
      blocks.push({ type: "code", text: code.join("\n") });
      open = undefined;
      continue;
    }
    if (line.trim() === "") {
      open = undefined;
      continue;
    }
    const heading = HEADING.exec(line)?.[1];
    if (heading !== undefined) {
      blocks.push({ type: "heading", lines: [readInline(heading)] });
      open = undefined;
      continue;
    }
    const numbered = NUMBERED.exec(line);
    const item = numbered?.[2] ?? BULLET.exec(line)?.[1];
    if (item !== undefined) {
      const ordered = numbered !== null;
      // A list with an empty line between its items is one list.
      const last = blocks.at(-1);
      if (last?.type === "list" && last.ordered === ordered) last.items.push(readInline(item));
      else blocks.push({ type: "list", ordered, start: Number(numbered?.[1] ?? 1), items: [readInline(item)] });
      open = undefined;
      continue;
    }
    if (open?.type === "paragraph") open.lines.push(readInline(line.trim()));
    else {
      open = { type: "paragraph", lines: [readInline(line.trim())] };
      blocks.push(open);
    }
  }
  return blocks;
}
