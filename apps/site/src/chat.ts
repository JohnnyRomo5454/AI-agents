/** The chat of the page: the support agent of this repository, running in the browser with the mock model. */
import type { Language } from "@ai-agents/contracts";
import { openAgent } from "./agent.ts";
import { CONTENT } from "./content.ts";
import { memorySearch, type SearchData } from "./memory-search.ts";

/** Written by the build. */
declare const SEARCH_DATA: SearchData;

const language: Language = document.documentElement.lang === "es" ? "es" : "en";
const text = CONTENT[language].chat;

const find = <T extends Element>(selector: string): T => {
  const found = document.querySelector<T>(selector);
  if (found === null) throw new Error(`The page has no ${selector}`);
  return found;
};

const messages = find<HTMLUListElement>(".messages");
const suggestions = find<HTMLDivElement>(".suggestions");
const form = find<HTMLFormElement>(".composer");
const input = find<HTMLInputElement>("#say");

const element = (tag: string, className: string, content: string): HTMLElement => {
  const made = document.createElement(tag);
  made.className = className;
  // Only text: what a visitor writes is never read as HTML.
  made.textContent = content;
  return made;
};

function show(from: "customer" | "agent" | "event", content: string, sources: string[] = []): void {
  const bubble = element("li", `bubble ${from}`, "");
  if (from !== "event") bubble.append(element("span", "who", from === "agent" ? text.assistant : text.you));
  bubble.append(element("p", "", content), ...sources.map((source) => element("span", "source", `${text.source}: ${source}`)));
  messages.append(bubble);
  // The start of a long answer stays in view.
  messages.scrollTop = Math.min(bubble.offsetTop - messages.offsetTop, messages.scrollHeight);
}

async function start(): Promise<void> {
  const agent = await openAgent(await memorySearch(SEARCH_DATA), language);
  let handedOff = false;
  let queue = Promise.resolve();

  const say = async (message: string): Promise<void> => {
    show("customer", message);
    if (handedOff) return show("event", text.afterHandoff);
    const answer = await agent.say(message);
    show("agent", answer.text, answer.citations.map(({ title, locator }) => [title, locator].filter(Boolean).join(", ")));
    if (answer.waitingForYes) show("event", text.waiting);
    if (answer.handoff) {
      handedOff = true;
      show("event", text.handoff);
    }
  };
  // One at a time, in the order in which they were written.
  const send = (message: string): void => {
    queue = queue.then(() => say(message)).catch(() => show("event", text.failed));
  };

  messages.replaceChildren();
  show("agent", agent.greeting);
  for (const suggestion of text.suggestions) {
    const button = element("button", "", suggestion);
    button.setAttribute("type", "button");
    button.addEventListener("click", () => send(suggestion));
    suggestions.append(button);
  }
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (message === "") return;
    input.value = "";
    send(message);
  });
  suggestions.hidden = false;
  form.hidden = false;
}

start().catch((error: unknown) => {
  console.error(error);
  show("event", text.failed);
});
