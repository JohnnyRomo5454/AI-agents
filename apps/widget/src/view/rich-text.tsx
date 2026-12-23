/** An answer. It only creates elements and text: there is no way for the answer to bring its own HTML. */
import type { ComponentChildren } from "preact";
import { readMarkdown, type Block, type Inline } from "../markdown.ts";

export interface RichTextProps {
  text: string;
  /** Draws the source with that number, or nothing when there is none. */
  cite: (number: number) => ComponentChildren;
}

export function RichText({ text, cite }: RichTextProps) {
  const inline = (parts: readonly Inline[]): ComponentChildren =>
    parts.map((part) => {
      switch (part.type) {
        case "text":
          return part.text;
        case "code":
          return <code dir="ltr">{part.text}</code>;
        case "strong":
          return <strong>{inline(part.children)}</strong>;
        case "em":
          return <em>{inline(part.children)}</em>;
        case "cite":
          return cite(part.number);
        case "link":
          return (
            <a href={part.href} target="_blank" rel="noopener noreferrer nofollow">
              {inline(part.children)}
            </a>
          );
      }
    });
  const block = (one: Block) => {
    switch (one.type) {
      case "code":
        return (
          // It scrolls sideways, and whoever has no mouse has to reach it.
          <pre dir="ltr" tabIndex={0}>
            <code>{one.text}</code>
          </pre>
        );
      case "list": {
        const items = one.items.map((item) => <li dir="auto">{inline(item)}</li>);
        return one.ordered ? (
          <ol dir="auto" start={one.start}>
            {items}
          </ol>
        ) : (
          <ul dir="auto">{items}</ul>
        );
      }
      case "heading":
      case "paragraph":
        return (
          <p dir="auto" class={one.type === "heading" ? "title" : undefined}>
            {one.lines.map((line, index) => [index > 0 && <br />, inline(line)])}
          </p>
        );
    }
  };
  return <div class="text rich">{readMarkdown(text).map(block)}</div>;
}
