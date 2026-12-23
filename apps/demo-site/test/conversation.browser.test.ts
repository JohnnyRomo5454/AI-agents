/** Whole conversations, as a visitor has them. With `SCREENSHOTS=yes` the pictures of the README are made again. */
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { devices, type Page } from "playwright";
import { describe, expect, it } from "vitest";
import { lastMessage, launcher, messages, openChat, panel, say, team, useWorld, visit } from "./world.ts";

useWorld();

const FOLDER = fileURLToPath(new URL(process.env.SCREENSHOTS === "yes" ? "../../../docs/images/" : "../../../.data/screenshots/", import.meta.url));
mkdirSync(FOLDER, { recursive: true });
const picture = async (page: Page, name: string): Promise<void> => {
  // The caret blinks, and the picture would not be the same twice.
  await page.screenshot({ path: `${FOLDER}${name}.png`, caret: "hide" });
};
const status = (page: Page) => panel(page).locator(".sub");
const notice = (page: Page) => panel(page).locator(".banner");

it("on a computer: sizes, sources, a quote with its yes, a reload and a person", async () => {
  const { page } = await visit("/", { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  await openChat(page);
  await expect.poll(() => messages(page)).toEqual([expect.stringContaining("I'm the AI assistant of Bright Home")]);
  await expect.poll(() => status(page).innerText()).toBe("AI assistant");

  // One of the questions to begin with.
  await panel(page).getByRole("button", { name: "How much is a deep cleaning?" }).click();
  await lastMessage(page).toContain("Which one is yours?");
  await say(page, "3 bedrooms");
  await lastMessage(page).toContain("Deep cleaning, 3 bedrooms: $265");

  // The number opens the source, with the words of the document.
  const answer = panel(page).locator(".row.agent").last();
  await answer.getByRole("button", { name: "Source 1: Services and prices 2026" }).click();
  await expect.poll(() => answer.locator(".source").innerText()).toContain("$265");
  await picture(page, "support-desktop");
  await answer.getByRole("button", { name: "1 source" }).click();
  expect(await answer.locator(".source").count()).toBe(0);

  await say(page, "I want a quote for a deep cleaning on Friday");
  await lastMessage(page).toContain("your name and a phone or an email");
  await say(page, "I'm Laura Gómez, 512-555-0142");
  await lastMessage(page).toContain("Do you confirm?");
  await picture(page, "support-confirmation");
  await panel(page).getByRole("button", { name: "Yes" }).click();
  await lastMessage(page).toContain("The team has your request");
  expect(await panel(page).getByRole("button", { name: "Yes" }).count()).toBe(0);

  const before = await messages(page);
  await page.reload();
  await expect.poll(() => messages(page)).toEqual(before);

  await panel(page).getByRole("button", { name: "Talk to a person" }).click();
  await expect.poll(() => notice(page).innerText()).toBe("A person will join you here soon");
  const sam = await (await team()).take();
  await expect.poll(() => notice(page).innerText()).toBe("A person is attending you");
  await sam.reply("Hi Laura, this is Sam. Friday at 9:00 is free. Is that good for you?");
  await lastMessage(page).toContain("this is Sam");
  await picture(page, "support-person");
  expect(await panel(page).getByRole("button", { name: "Talk to a person" }).count()).toBe(0);
  // With a person, the agent says nothing.
  await say(page, "How much is oven cleaning?");
  await sam.reply("It is $38. See you on Friday!");
  await lastMessage(page).toContain("See you on Friday!");
  expect((await messages(page)).filter((text) => text.includes("$38"))).toHaveLength(1);
  await sam.close();
  await expect.poll(() => notice(page).innerText()).toContain("This conversation ended");
});

describe("on a phone", () => {
  const { defaultBrowserType: _, ...phone } = devices["iPhone 14"] ?? devices["Pixel 7"] ?? { defaultBrowserType: "chromium" };

  it("covers the screen, speaks Spanish, and gives the page back", async () => {
    const { page } = await visit("/es/", { ...phone, locale: "es-MX" });
    await openChat(page);
    const size = page.viewportSize();
    expect(await panel(page).boundingBox()).toMatchObject({ x: 0, y: 0, width: size?.width, height: size?.height });
    // The keyboard does not open by itself over the greeting.
    expect(await page.evaluate(() => document.querySelector("#ai-agents-widget")?.shadowRoot?.activeElement?.className)).toBe("panel");
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe("hidden");

    await say(page, "¿Hasta cuándo puedo cancelar gratis?");
    await lastMessage(page).toContain("24 horas");
    await say(page, "Quiero consultar mi visita JOB-1042");
    await lastMessage(page).toContain("¿con qué teléfono o correo la pediste?");
    await say(page, "laura@example.test");
    await lastMessage(page).toContain("Tu visita JOB-1042 está programada");
    await picture(page, "support-phone");

    await panel(page).getByRole("button", { name: "Cerrar el chat" }).click();
    expect(await panel(page).count()).toBe(0);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe("hidden");
  });

  it("the keyboard does not cover what is being written", async () => {
    const { page } = await visit("/", phone);
    await openChat(page);
    await say(page, "How much is oven cleaning?");
    await lastMessage(page).toContain("$38");
    // A real keyboard makes the visible part smaller, and on an iPhone also moves it. The page does not change.
    const free = 380;
    await page.evaluate((height) => {
      const view = window.visualViewport;
      Object.defineProperty(view, "height", { configurable: true, get: () => height });
      Object.defineProperty(view, "offsetTop", { configurable: true, get: () => 40 });
      view?.dispatchEvent(new Event("resize"));
    }, free);
    await expect.poll(async () => (await panel(page).boundingBox())?.height).toBe(free);
    for (const part of [panel(page).getByRole("textbox"), panel(page).locator(".list .text").last()]) {
      const box = await part.boundingBox();
      expect(box?.y).toBeGreaterThanOrEqual(40);
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(40 + free);
    }
  });
});

it("two tabs of the same visitor are one conversation", async () => {
  const { page, open } = await visit();
  await openChat(page);
  await say(page, "How late can I cancel for free?");
  await lastMessage(page).toContain("24 hours");
  const other = await open();
  await openChat(other);
  const said = await messages(page);
  await expect.poll(() => messages(other)).toEqual(said);

  // Both write at the same time.
  await Promise.all([say(page, "How much is oven cleaning?"), say(other, "Do you accept cash?")]);
  await expect.poll(async () => (await messages(page)).join("\n")).toMatch(/\$38|cash/);
  await expect.poll(async () => (await messages(page)).length).toBeGreaterThan(said.length + 2);
  for (const question of ["How much is oven cleaning?", "Do you accept cash?"]) {
    for (const tab of [page, other]) await expect.poll(async () => (await messages(tab)).filter((text) => text === question).length).toBe(1);
  }
  // The answer to one can arrive while the other is written: in the end, both tabs have the same.
  await expect.poll(async () => JSON.stringify(await messages(page)) === JSON.stringify(await messages(other))).toBe(true);
});

it("two tabs that open the chat at the same moment are also one visitor", async () => {
  const { page, open } = await visit();
  const other = await open();
  await Promise.all([openChat(page), openChat(other)]);
  await say(page, "Do you accept cash?");
  await expect.poll(async () => (await messages(other)).join()).toContain("We do not accept cash");
});

it("an answer that arrives with the chat closed is announced on the button", async () => {
  const { page } = await visit();
  await page.getByRole("button", { name: "Oven $38" }).click();
  await panel(page).getByRole("textbox").waitFor();
  await page.keyboard.press("Escape");
  await expect.poll(() => launcher(page).getAttribute("aria-label")).toBe("Open the chat. 1 new message");
  await launcher(page).click();
  await lastMessage(page).toContain("$38");
  await page.keyboard.press("Escape");
  expect(await launcher(page).getAttribute("aria-label")).toBe("Open the chat");
});
