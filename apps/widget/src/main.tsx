/** The entry of the script: one line in a page, `<script src=".../widget.js" data-key="..." defer></script>`. */
import { render } from "preact";
import { Chat, type Browser } from "./chat.ts";
import { readConfig, type Config } from "./config.ts";
import { STYLES } from "./styles.ts";
import { App } from "./view/app.tsx";

declare global {
  interface Window {
    /** For the buttons of the page: `onclick="aiAgentsWidget.open()"`. */
    aiAgentsWidget?: { open: () => void; close: () => void; ask: (question: string) => void };
  }
}

/** A hidden tab lets its connection go: a browser gives only a few to each server. */
const HIDDEN_MS = 30_000;
const NAME = "ai-agents-widget";

const warn = (message: string): void => console.warn(`[${NAME}] ${message}`);
// It only exists while the script runs for the first time.
const script = (document.currentScript ?? document.querySelector("script[data-key][src*='widget']")) as HTMLScriptElement | null;

/** Some browsers fail only by asking for the storage. */
function storage(name: "localStorage" | "sessionStorage"): Storage | undefined {
  try {
    return window[name];
  } catch {
    return undefined;
  }
}
const nowhere = { getItem: () => null, setItem: () => undefined };

const browser: Browser = {
  fetch: (url, init) => fetch(url, { ...init, credentials: "omit", referrerPolicy: "strict-origin-when-cross-origin" }),
  shared: storage("localStorage") ?? nowhere,
  own: storage("sessionStorage") ?? nowhere,
  wait: (ms, signal) =>
    new Promise((resolve) => {
      if (signal.aborted) return resolve();
      const timer = setTimeout(resolve, ms);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        resolve();
      });
    }),
  newId: () => [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
  random: () => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) / 2 ** 32,
  // Only on HTTPS and localhost. Without it, two tabs opened at the same moment can be two visitors.
  lock: async (name, run) => ("locks" in navigator ? navigator.locks.request(name, run) : run()),
};

function mount(config: Config, nonce: string): void {
  const host = document.createElement("div");
  host.id = NAME;
  const shadow = host.attachShadow({ mode: "open" });
  try {
    // Accepted by a page with a strict CSP, which refuses a <style>.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLES);
    shadow.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement("style");
    style.nonce = nonce;
    style.textContent = STYLES;
    shadow.append(style);
  }
  const place = document.createElement("div");
  shadow.append(place);
  document.body.append(host);
  // Some sites change of page by replacing their body, and the chat would leave with the old one.
  const watcher = new MutationObserver(() => {
    if (!host.isConnected) document.body?.append(host);
    follow();
  });
  let followed: HTMLElement | undefined;
  const follow = (): void => {
    if (followed === document.body) return;
    followed = document.body ?? undefined;
    watcher.disconnect();
    watcher.observe(document.documentElement, { childList: true });
    if (followed !== undefined) watcher.observe(followed, { childList: true });
  };
  follow();

  const chat = new Chat({ server: config.server, key: config.key, language: config.language, browser });
  const openName = `ai-agents:${config.key}:open`;
  const recall = (): string | null => {
    try {
      return browser.own.getItem(openName);
    } catch {
      return null;
    }
  };
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const full = matchMedia("(max-width: 480px), (max-height: 480px)");
  let isOpen = recall() === "yes" && !full.matches;

  const draw = (): void => {
    const view = window.visualViewport;
    const free = view?.height ?? window.innerHeight;
    // The keyboard of a phone makes the visible part smaller, and leaves the page as it was.
    const hasKeyboard = full.matches && window.innerHeight - free > 120;
    host.style.setProperty("--free", `${free}px`);
    host.style.setProperty("--top", `${view?.offsetTop ?? 0}px`);
    render(
      <App
        config={config}
        chat={chat}
        isOpen={isOpen}
        isDark={config.theme === "dark" || (config.theme === "auto" && dark.matches)}
        isFull={full.matches}
        hasKeyboard={hasKeyboard}
        onOpen={() => toggle(true)}
        onClose={() => toggle(false)}
      />,
      place,
    );
  };
  /** The page behind a full screen chat does not move. */
  let overflow: string | undefined;
  const holdPage = (): void => {
    const { style } = document.documentElement;
    if (isOpen && full.matches) {
      overflow ??= style.overflow;
      style.overflow = "hidden";
    } else if (overflow !== undefined) {
      style.overflow = overflow;
      overflow = undefined;
    }
  };
  const toggle = (next: boolean): void => {
    isOpen = next;
    try {
      // "no" also means that there was a conversation: its answers are announced while the chat is closed.
      browser.own.setItem(openName, next ? "yes" : "no");
    } catch {
      // The chat works anyway.
    }
    if (next) chat.start();
    holdPage();
    draw();
  };

  // Nothing is asked to the server until somebody opens the chat.
  if (recall() !== null) chat.start();
  draw();

  let leaving: ReturnType<typeof setTimeout> | undefined;
  document.addEventListener("visibilitychange", () => {
    clearTimeout(leaving);
    if (document.hidden) leaving = setTimeout(() => chat.stop(), HIDDEN_MS);
    else if (recall() !== null || isOpen) {
      chat.start();
      chat.wake();
    }
  });
  window.addEventListener("online", () => chat.wake());
  dark.addEventListener("change", draw);
  full.addEventListener("change", () => {
    holdPage();
    draw();
  });
  window.visualViewport?.addEventListener("resize", draw);
  window.visualViewport?.addEventListener("scroll", draw);
  asked = (open, question) => {
    toggle(open);
    if (question !== undefined && question.trim() !== "") chat.send(question.trim());
  };
  for (const [open, question] of waiting) asked(open, question);
}

/** What the page asks before the widget is ready waits for it. */
const waiting: [open: boolean, question?: string][] = [];
let asked = (open: boolean, question?: string): void => void waiting.push(question === undefined ? [open] : [open, question]);

if (window.aiAgentsWidget !== undefined) warn("The script is twice in this page. Only the first one counts.");
else if (script === null) warn("The script could not find its own tag. Load it with a <script> in the page.");
else {
  const config = readConfig(
    { data: script.dataset, scriptUrl: script.src, pageUrl: document.baseURI, languages: [document.documentElement.lang, ...navigator.languages] },
    warn,
  );
  const { nonce } = script;
  if (config !== undefined) {
    window.aiAgentsWidget = { open: () => asked(true), close: () => asked(false), ask: (question) => asked(true, String(question)) };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => mount(config, nonce));
    else mount(config, nonce);
  }
}
