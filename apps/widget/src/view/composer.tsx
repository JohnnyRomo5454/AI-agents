import { useLayoutEffect, useState } from "preact/hooks";
import type { RefObject } from "preact";
import type { Texts } from "../texts.ts";
import { SendIcon } from "./icons.tsx";

/** The server accepts more. This is already a page of text. */
const MAX_LENGTH = 4000;

export function Composer({ input, texts, onSend }: { input: RefObject<HTMLTextAreaElement | null>; texts: Texts; onSend: (text: string) => void }) {
  const [text, setText] = useState("");
  const isEmpty = text.trim() === "";

  // As high as what is written, up to a limit that the styles know.
  useLayoutEffect(() => {
    const area = input.current;
    if (area === null) return;
    area.style.height = "auto";
    area.style.height = `${Math.max(area.scrollHeight, 40)}px`;
  }, [text, input]);

  const send = (): void => {
    if (isEmpty) return;
    onSend(text.trim());
    setText("");
    input.current?.focus();
  };
  return (
    <form
      class="write"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <textarea
        ref={input}
        rows={1}
        dir="auto"
        value={text}
        maxLength={MAX_LENGTH}
        placeholder={texts.placeholder}
        aria-label={texts.placeholder}
        enterkeyhint="send"
        onInput={(event) => setText(event.currentTarget.value)}
        onKeyDown={(event) => {
          // While a word is being composed, in Japanese for example, Enter chooses it.
          if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
          event.preventDefault();
          send();
        }}
      />
      <button type="submit" class="send" disabled={isEmpty} aria-label={texts.send}>
        <SendIcon />
      </button>
    </form>
  );
}
