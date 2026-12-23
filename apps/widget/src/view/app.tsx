import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Chat } from "../chat.ts";
import type { Config } from "../config.ts";
import { currentOptions, isThinking, type State } from "../state.ts";
import { TEXTS } from "../texts.ts";
import { colorsFrom } from "../theme.ts";
import { Composer } from "./composer.tsx";
import { ChatIcon, CloseIcon } from "./icons.tsx";
import { Answer, Mine } from "./message.tsx";
import { RichText } from "./rich-text.tsx";

/** After this long without an answer, the visitor is told that it is slow. */
const SLOW_MS = 25_000;
/** This close to the end, the visitor is reading the last message. */
const NEAR_END = 60;

export interface AppProps {
  config: Config;
  chat: Chat;
  isOpen: boolean;
  isDark: boolean;
  /** The panel covers the page: a phone. */
  isFull: boolean;
  hasKeyboard: boolean;
  onOpen: () => void;
  onClose: () => void;
}

const useChat = (chat: Chat): State => {
  const [state, setState] = useState(chat.state);
  useLayoutEffect(() => {
    setState(chat.state);
    return chat.subscribe(setState);
  }, [chat]);
  return state;
};

/** True when `isActive` has been so for `ms`. */
function useSlow(isActive: boolean, ms: number): boolean {
  const [isSlow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!isActive) return;
    const timer = setTimeout(() => setSlow(true), ms);
    return () => clearTimeout(timer);
  }, [isActive, ms]);
  return isSlow;
}

export function App({ config, chat, isOpen, isDark, isFull, hasKeyboard, onOpen, onClose }: AppProps) {
  const state = useChat(chat);
  const texts = TEXTS[config.language];
  const colors = colorsFrom(config.color, isDark ? "dark" : "light");
  const launcher = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  const received = state.messages.filter(({ author }) => author !== "customer").length;
  const [seen, setSeen] = useState<number>();
  useEffect(() => {
    // What was there before the page was loaded was already read.
    if (isOpen || (seen === undefined && state.connection === "online")) setSeen(received);
  }, [isOpen, received, state.connection]);
  const unread = isOpen || seen === undefined ? 0 : Math.max(0, received - seen);

  useEffect(() => {
    if (wasOpen.current && !isOpen) launcher.current?.focus();
    wasOpen.current = isOpen;
  }, [isOpen]);

  return (
    <div
      class={`root ${isDark ? "dark" : ""} ${config.position} ${isOpen ? "open" : ""} ${hasKeyboard ? "keyboard" : ""}`}
      style={{ "--accent": colors.accent, "--on-accent": colors.onAccent, "--accent-text": colors.accentText }}
      lang={config.language}
      dir="ltr"
    >
      {isOpen && <Panel state={state} config={config} chat={chat} isFull={isFull} onClose={onClose} />}
      <button ref={launcher} type="button" class="launcher" aria-expanded={isOpen} aria-label={isOpen ? texts.close : unread > 0 ? `${texts.open}. ${texts.unread(unread)}` : texts.open} onClick={isOpen ? onClose : onOpen}>
        {isOpen ? <CloseIcon /> : <ChatIcon />}
        {unread > 0 && (
          <span class="count" aria-hidden="true">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
    </div>
  );
}

function Panel({ state, config, chat, isFull, onClose }: { state: State; config: Config; chat: Chat; isFull: boolean; onClose: () => void }) {
  const texts = TEXTS[config.language];
  const { status, connection, messages, pending, live } = state;
  const panel = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement | null>(null);
  const isAtEnd = useRef(true);
  const [isBehind, setBehind] = useState(false);

  // On a phone the keyboard would open by itself and hide the greeting: the panel takes the focus, and not the text.
  useEffect(() => (isFull ? panel.current : input.current)?.focus(), []);

  const toEnd = (): void => {
    const area = scroll.current;
    if (area !== null) area.scrollTop = area.scrollHeight;
  };
  // Whoever went up to read is not taken away from there.
  useLayoutEffect(() => {
    if (isAtEnd.current) toEnd();
    else setBehind(true);
  }, [messages, pending, live]);
  // When the keyboard opens, there is less room and the end must stay in sight.
  useEffect(() => {
    const area = scroll.current;
    if (area === null) return;
    const observer = new ResizeObserver(() => isAtEnd.current && toEnd());
    observer.observe(area);
    return () => observer.disconnect();
  }, []);

  const send = (text: string): void => {
    isAtEnd.current = true;
    chat.send(text);
  };
  const isThinkingNow = isThinking(state);
  const isSlow = useSlow(isThinkingNow, SLOW_MS);
  const title = config.title ?? texts.title;
  const byPerson = status === "human" || status === "waiting_human";
  const isNew = messages.length === 0 && pending.length === 0;
  const options = isNew ? config.suggestions : currentOptions(state);
  const greeting = config.greeting ?? state.greeting;

  /** Everything that can receive the focus, in order: with the page covered, Tab goes around here. */
  const keepFocus = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && !event.isComposing) {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab" || !isFull || panel.current === null) return;
    const all = [...panel.current.querySelectorAll<HTMLElement>("a[href], button:not(:disabled), textarea, [tabindex='0']")];
    const active = (panel.current.getRootNode() as ShadowRoot).activeElement;
    const edge = event.shiftKey ? all[0] : all.at(-1);
    if (active !== edge && active !== panel.current) return;
    if (active === panel.current && !event.shiftKey) return;
    event.preventDefault();
    (event.shiftKey ? all.at(-1) : all[0])?.focus();
  };

  return (
    <div ref={panel} class="panel" role="dialog" aria-modal={isFull} aria-label={`${title}, ${texts.assistant}`} tabIndex={-1} onKeyDown={keepFocus}>
      <header class="head">
        <Logo url={config.logo} title={title} />
        <div class="who">
          <h2 class="name">{title}</h2>
          <p class="sub">
            <span class={`dot ${connection !== "online" ? "off" : status === "waiting_human" ? "away" : ""}`} />
            {connection === "connecting" ? texts.connecting : byPerson ? (status === "human" ? texts.person : texts.waiting) : texts.assistant}
          </p>
        </div>
        <button type="button" class="icon" aria-label={texts.close} onClick={onClose}>
          <CloseIcon />
        </button>
      </header>

      <div role="status">
        {connection === "offline" && <p class="banner">{texts.offline}</p>}
        {connection === "refused" && <p class="banner">{texts.refused}</p>}
        {connection === "online" && byPerson && <p class="banner person">{status === "human" ? texts.person : texts.waiting}</p>}
        {connection === "online" && status === "closed" && <p class="banner">{texts.ended}</p>}
      </div>

      <div
        ref={scroll}
        class="scroll"
        tabIndex={0}
        role="region"
        aria-label={title}
        onScroll={({ currentTarget: area }) => {
          isAtEnd.current = area.scrollHeight - area.scrollTop - area.clientHeight < NEAR_END;
          if (isAtEnd.current) setBehind(false);
        }}
      >
        <div role="log" aria-live="polite">
          <ol class="list">
            {greeting !== "" && (
              <li class="row agent" key="greeting">
                <RichText text={greeting} cite={() => null} />
              </li>
            )}
            {messages.map((message) => (message.author === "customer" ? <Mine key={message.id} text={message.text} texts={texts} /> : <Answer key={message.id} message={message} texts={texts} />))}
            {pending.map(({ id, text, state: sending, reason }) => (
              <Mine key={id} text={text} texts={texts} isPending={sending === "sending"} failed={sending === "failed" ? texts.failed[reason ?? "offline"] : undefined} onRetry={() => chat.retry(id)} />
            ))}
          </ol>
        </div>
        <div class="extra">
          {/* It would be read again with each word. The whole answer is read when it arrives to the list. */}
          {live !== undefined && (
            <div class="row agent" aria-hidden="true">
              <RichText text={live.text} cite={() => null} />
            </div>
          )}
          {isThinkingNow && (
            <div class="thinking" aria-hidden="true">
              <i />
              <i />
              <i />
            </div>
          )}
          {isSlow && <p class="slow">{texts.slow}</p>}
          {options.length > 0 && connection !== "refused" && (
            <div class={`choices ${isNew ? "starters" : ""}`}>
              {options.map((option) => (
                <button type="button" class="choice" key={option} dir="auto" onClick={() => send(option)}>
                  {option}
                </button>
              ))}
            </div>
          )}
        </div>
        <p class="hidden" role="status">
          {isThinkingNow || live !== undefined ? texts.writing : ""}
        </p>
      </div>

      <footer class="foot">
        {isBehind && (
          <div class="latest">
            <button type="button" onClick={toEnd}>
              {texts.newMessages}
            </button>
          </div>
        )}
        <Composer input={input} texts={texts} onSend={send} />
        <div class="under">
          <p>{byPerson ? "" : texts.notice}</p>
          {!byPerson && (
            <button type="button" class="link" onClick={() => send(texts.askPersonMessage)}>
              {texts.askPerson}
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}

function Logo({ url, title }: { url: string | undefined; title: string }) {
  const [isBroken, setBroken] = useState(false);
  if (url !== undefined && !isBroken) return <img class="logo" src={url} alt="" referrerpolicy="no-referrer" onError={() => setBroken(true)} />;
  return (
    <span class="logo initial" aria-hidden="true">
      {[...title][0]?.toUpperCase()}
    </span>
  );
}
