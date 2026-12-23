/** A real Chromium, the website and the real server of the chat, joined by a cable that can be cut. */
import { existsSync } from "node:fs";
import type { ModelProvider } from "@ai-agents/contracts";
import { MockModel } from "@ai-agents/models";
import { brightHome } from "@ai-agents/server";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "playwright";
import { afterAll, beforeAll, expect, onTestFinished } from "vitest";
import { startDemo, type RunningDemo } from "../demo/demo.ts";
import { openLine } from "./line.ts";

/** Some machines have one already. Otherwise: `npx playwright install chromium`. */
const INSTALLED = "/opt/pw-browsers/chromium";

/** Long, and without anything that the agent would have to prove. */
export const LONG = [
  "This story begins with a door.",
  ...["kitchen", "bathroom", "bedroom", "living room", "attic", "garden"].flatMap((room) =>
    ["door", "window", "lamp", "fire"].map((light) => `In the ${room}, in the light of the ${light}, somebody moved every chair and looked behind it with care.`),
  ),
  "And here the story ends.",
].join(" ");

/** The model of the demo, that also gives a very long answer when it is asked for one. */
function model(): ModelProvider {
  const inner = brightHome.model();
  return {
    name: inner.name,
    stream: (request, signal) => {
      const last = request.messages.findLast(({ role }) => role === "user");
      return (JSON.stringify(last ?? "").includes("long story") ? MockModel.script([{ text: LONG }]) : inner).stream(request, signal);
    },
  };
}

export const world = {} as { browser: Browser; demo: RunningDemo; line: Awaited<ReturnType<typeof openLine>> };

export function useWorld(): void {
  beforeAll(async () => {
    const [browser, demo] = await Promise.all([
      chromium.launch({
        ...(existsSync(INSTALLED) ? { executablePath: INSTALLED } : {}),
        // A page that a test changes has no address for the browser, which then does not let it speak to localhost.
        args: ["--disable-features=LocalNetworkAccessChecks"],
      }),
      startDemo({ business: { ...brightHome, model }, wordMs: 30 }),
    ]);
    const line = await openLine(demo.server);
    demo.connect({ server: line.url, key: demo.demo.widgetKey });
    Object.assign(world, { browser, demo, line });
  });
  afterAll(async () => {
    await world.browser?.close();
    await world.line?.close();
    await world.demo?.stop();
  });
}

/** A visitor of the website. What the page complains about makes the test fail, unless it is expected. */
export async function visit(path = "/", options: BrowserContextOptions & { html?: (page: string) => string; headers?: Record<string, string>; expectErrors?: boolean } = {}) {
  const { html, headers, expectErrors = false, ...rest } = options;
  const context = await world.browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-US", reducedMotion: "reduce", ...rest });
  const problems: string[] = [];
  const open = async (): Promise<Page> => {
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    if (html !== undefined || headers !== undefined) {
      await page.route(`${world.demo.site}${path}`, async (route) => {
        const response = await route.fetch();
        const text = await response.text();
        await route.fulfill({ response, headers: { ...response.headers(), ...headers }, body: html === undefined ? text : html(text) });
      });
    }
    await page.goto(`${world.demo.site}${path}`);
    return page;
  };
  onTestFinished(async () => {
    await context.close();
    if (!expectErrors) expect(problems).toEqual([]);
  });
  return { page: await open(), context, open, problems };
}

export const panel = (page: Page) => page.getByRole("dialog");
export const launcher = (page: Page) => page.locator("#ai-agents-widget .launcher");
export const openChat = async (page: Page): Promise<void> => {
  await launcher(page).click();
  await panel(page).getByRole("textbox").waitFor();
};
export async function say(page: Page, text: string): Promise<void> {
  const box = panel(page).getByRole("textbox");
  await box.fill(text);
  await box.press("Enter");
}
/** Every message in sight, without the hidden words that say who wrote it. */
export const messages = (page: Page): Promise<string[]> => panel(page).locator(".list .text").allInnerTexts();
export const lastMessage = (page: Page) => expect.poll(async () => (await messages(page)).at(-1) ?? "");

/** Somebody of the team, with the API of the inbox. */
export async function team() {
  const { server, demo } = world.demo;
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${server}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const login = await post("/v1/panel/login", demo.owner);
  const { csrfToken } = (await login.json()) as { csrfToken: string };
  const headers = { cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "", "x-csrf-token": csrfToken };
  let replies = 0;
  return {
    /** The conversation that waits. There is one in each test. */
    take: async (): Promise<{ reply: (text: string) => Promise<void>; close: () => Promise<void> }> => {
      const { items } = (await (await fetch(`${server}/v1/conversations?status=waiting_human`, { headers })).json()) as { items: { id: string }[] };
      const path = `/v1/conversations/${items[0]?.id ?? ""}`;
      expect((await post(`${path}/take`, {}, headers)).status).toBe(200);
      return {
        reply: async (text) => {
          const response = await post(`${path}/reply`, { text }, { ...headers, "idempotency-key": `reply-${++replies}-${items[0]?.id ?? ""}` });
          expect(response.ok, await response.text()).toBe(true);
        },
        close: async () => void (await post(`${path}/close`, {}, headers)),
      };
    },
  };
}
