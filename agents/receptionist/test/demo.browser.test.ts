/** The page of the demo in a real browser: what is seen in a video has to be what happened. */
import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openBrightHome } from "@ai-agents/support/testing";
import axe from "axe-core";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import type { RecordedCall } from "../demo/calls.ts";
import { pageOf } from "../demo/page.ts";
import { recordCalls } from "../demo/record.ts";

/** Some machines have one already. Otherwise: `npx playwright install chromium`. */
const INSTALLED = "/opt/pw-browsers/chromium";
let browser: Browser;
let address: string;
let calls: RecordedCall[];

beforeAll(async () => {
  const { knowledge, close } = await openBrightHome();
  calls = await recordCalls(knowledge, () => undefined);
  await close();
  const file = join(await mkdtemp(join(tmpdir(), "receptionist-")), "page.html");
  await writeFile(file, await pageOf(calls));
  address = pathToFileURL(file).href;
  browser = await chromium.launch(existsSync(INSTALLED) ? { executablePath: INSTALLED } : {});
});
afterAll(() => browser.close());

async function open(call: string, { width = 1280, height = 800, before }: { width?: number; height?: number; before?: string } = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height } });
  onTestFinished(() => context.close());
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", ({ message }) => problems.push(message));
  page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
  page.on("request", (request) => { if (/^https?:/.test(request.url())) problems.push(`It asked the network for ${request.url()}`); });
  onTestFinished(() => expect(problems).toEqual([]));
  if (before !== undefined) await page.addInitScript(before);
  await page.goto(`${address}#${call}`);
  await page.waitForSelector("html[data-ready]");
  return page;
}
const all = (page: Page): Promise<void> => page.getByRole("button", { name: "Show it all" }).click();

describe("the page of the calls", () => {
  it("shows a whole call: the words, the mistakes of the line, the requests, the calendar and the record", async () => {
    const page = await open("books");
    expect(await page.locator(".visit.mine").count()).toBe(0);
    await all(page);
    const call = calls.find(({ id }) => id === "books");
    const said = call?.moments.filter(({ type }) => type === "agent" || type === "caller").length;
    await expect.poll(() => page.locator("#talk .words").count()).toBe(said);
    expect(await page.locator("#talk").innerText()).toContain("Heard as “Lora Gómez.”");
    expect(await page.locator("#steps").innerText()).toContain("Nothing is done yet. It waits for a yes to the whole question");
    // One, on its last day.
    expect(await page.locator(".visit.mine").allInnerTexts()).toEqual([expect.stringMatching(/15:00\s+Laura Gómez/)]);
    expect(await page.locator("#record").innerText()).toContain("Laura Gómez");
  });

  it("plays it in time, stops, and goes on from there", async () => {
    const page = await open("emergency");
    await page.getByRole("button", { name: /^Speed/ }).click();
    await page.getByRole("button", { name: /^Speed/ }).click();
    await page.getByRole("button", { name: "Play" }).click();
    await expect.poll(() => page.locator("#talk .caller").count()).toBe(1);
    await page.getByRole("button", { name: "Pause" }).click();
    const until = await page.locator("#talk .words").count();
    await page.waitForTimeout(700);
    expect(await page.locator("#talk .words").count()).toBe(until);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect.poll(() => page.locator("#line").innerText()).toBe("The call ended");
    expect(await page.locator("#talk .words").allInnerTexts()).toHaveLength(3);
    expect(await page.locator("#talk").innerText()).toContain("nine one one");
    expect(await page.getByRole("button", { name: "Play again" }).count()).toBe(1);
  });

  it("reads each one aloud, in its language, and is quiet when it stops", async () => {
    // A machine without voices, and a browser that says what it was asked.
    const voice = `
      window.said = [];
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
      Object.defineProperty(window, "speechSynthesis", { value: { getVoices: () => [], cancel: () => window.said.push("cancel"), speak: (one) => { window.said.push([one.lang, one.pitch, one.text]); setTimeout(() => one.onend(), 5); } } });`;
    const page = await open("moves", { before: voice });
    for (let times = 0; times < 2; times++) await page.getByRole("button", { name: /^Speed/ }).click();
    await page.getByRole("button", { name: "Voice off" }).click();
    await page.getByRole("button", { name: "Play" }).click();
    await expect.poll(() => page.evaluate("window.said.filter((one) => one !== 'cancel').length"), { timeout: 20_000 }).toBeGreaterThan(1);
    await page.getByRole("button", { name: "Pause" }).click();
    const said = await page.evaluate<(string | [string, number, string])[]>("window.said");
    const [agent, caller] = said.filter((one) => typeof one !== "string");
    expect(agent).toEqual(["es-US", 1.05, expect.stringContaining("Soy el asistente de IA")]);
    expect(caller).toEqual(["es-US", 0.8, "Hola, quiero cambiar mi visita a mañana a las diez."]);
    expect(said.at(-1)).toBe("cancel");
  });

  it("starts another call from zero", async () => {
    const page = await open("books");
    await all(page);
    await expect.poll(() => page.locator("#record").isVisible()).toBe(true);
    await page.getByRole("button", { name: "A smell of gas" }).click();
    expect(await page.locator("#record").isVisible()).toBe(false);
    expect(await page.locator(".visit.mine").count()).toBe(0);
    expect(await page.locator("#talk").innerText()).not.toContain("Laura");
  });

  it.each([[1280, 800], [360, 740]])("fits, and anybody can use it: %i by %i", async (width, height) => {
    const page = await open("taken", { width, height });
    await all(page);
    await expect.poll(() => page.locator("#record").isVisible()).toBe(true);
    expect(await page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")).toBeLessThanOrEqual(0);
    await page.evaluate(axe.source);
    const violations = await page.evaluate(`axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] }).then(({ violations }) => violations.map(({ id, nodes }) => id + ": " + nodes.map(({ html }) => html.slice(0, 120)).join(" | ")))`);
    expect(violations).toEqual([]);
  });

  it("does not let the words of a caller become code", async () => {
    const [first] = calls;
    if (first === undefined) throw new Error("There are no calls");
    const evil = "</script><img src=x onerror=alert(1)>";
    const html = await pageOf([{ ...first, moments: [{ type: "caller", atSeconds: 0, text: evil, seconds: 1 }] }]);
    expect(html).not.toContain(evil);
    const page = await browser.newPage();
    onTestFinished(() => page.close());
    await page.setContent(html);
    await all(page);
    await expect.poll(() => page.locator("#talk .words").innerText()).toContain("<img src=x");
    expect(await page.locator("#talk img").count()).toBe(0);
  });
});
