import { useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Citation, Message } from "../protocol.ts";
import type { Texts } from "../texts.ts";
import { ArrowIcon } from "./icons.tsx";
import { RichText } from "./rich-text.tsx";

/** The numbers of the server grow during the whole conversation. In each message, the reader finds 1, 2, 3. */
function numbered(citations: readonly Citation[], text: string): Map<number, Citation & { shown: number }> {
  const used = citations.filter(({ number }) => text.includes(`[${number}]`));
  return new Map(used.map((citation, index) => [citation.number, { ...citation, shown: index + 1 }]));
}

export function Answer({ message, texts }: { message: Message; texts: Texts }) {
  const { author, text, citations } = message;
  const [isOpen, setOpen] = useState(false);
  const [current, setCurrent] = useState<number>();
  const id = useId();
  const list = useRef<HTMLDivElement | null>(null);
  const sources = numbered(citations, text);
  // It opens below, and often under the box where one writes.
  useLayoutEffect(() => {
    if (isOpen) (list.current?.querySelector(".current") ?? list.current)?.scrollIntoView({ block: "nearest" });
  }, [isOpen, current]);

  const show = (number: number): void => {
    const again = isOpen && current === number;
    setOpen(!again);
    setCurrent(again ? undefined : number);
  };
  return (
    <li class={`row ${author}`}>
      <span class={author === "staff" ? "author" : "hidden"}>{author === "staff" ? texts.team : texts.assistant}</span>
      <RichText
        text={text}
        cite={(number) => {
          const source = sources.get(number);
          return source === undefined ? null : (
            <button type="button" class="cite" aria-expanded={isOpen && current === number} aria-controls={id} aria-label={texts.source(source.shown, source.title)} onClick={() => show(number)}>
              {source.shown}
            </button>
          );
        }}
      />
      {sources.size > 0 && (
        <div class="sources">
          <button
            type="button"
            class="toggle"
            aria-expanded={isOpen}
            aria-controls={id}
            onClick={() => {
              setOpen(!isOpen);
              setCurrent(undefined);
            }}
          >
            <ArrowIcon />
            {texts.sources(sources.size)}
          </button>
          <div id={id} ref={list} hidden={!isOpen}>
            {isOpen &&
              [...sources.values()].map(({ number, shown, title, locator, quote }) => (
                <div class={`source ${number === current ? "current" : ""}`} dir="auto">
                  <b>
                    {shown}. {title}
                  </b>
                  {locator !== "" && <div class="place">{locator}</div>}
                  {quote !== "" && <blockquote>{quote}</blockquote>}
                </div>
              ))}
          </div>
        </div>
      )}
    </li>
  );
}

export function Mine({ text, texts, failed, isPending = false, onRetry }: { text: string; texts: Texts; failed?: string | undefined; isPending?: boolean; onRetry?: () => void }) {
  return (
    <li class={`row mine ${isPending ? "pending" : ""} ${failed === undefined ? "" : "failed"}`}>
      <span class="hidden">{texts.you}</span>
      <div class="text" dir="auto">
        {text}
      </div>
      {failed !== undefined && (
        <div class="problem">
          {failed}
          <button type="button" class="link" onClick={onRetry}>
            {texts.retry}
          </button>
        </div>
      )}
    </li>
  );
}
