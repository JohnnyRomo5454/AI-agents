/** Pages that break other widgets, a server that falls, and texts that want to do harm. */
import axe from "axe-core";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { lastMessage, launcher, LONG, messages, openChat, panel, say, team, useWorld, visit, world } from "./world.ts";

useWorld();

/** How the widget looks, in numbers. */
const looks = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector("#ai-agents-widget")?.shadowRoot;
    return [".launcher", ".panel", ".name", ".list .text", "textarea", ".send"].map((selector) => {
      const element = root?.querySelector(selector);
      if (!element) return [selector, "is not there"];
      const { x, y, width, height } = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return [selector, x, y, width, height, style.fontSize, style.fontFamily, style.color, style.backgroundColor, style.display, style.visibility, style.opacity, style.textTransform, style.letterSpacing];
    });
  });

describe("the page", () => {
  it.each([
    ["* { all: unset }", "* { all: unset }"],
    ["everything important", "* { all: unset !important; } div, button, textarea, p { display: none !important; position: static !important; transform: scale(3) !important; opacity: .1 !important; font: 40px serif !important; text-transform: uppercase !important; letter-spacing: 9px !important; color: red !important; z-index: 0 !important; width: 900px !important }"],
    ["inherited styles", "html, body { font: italic 40px cursive; line-height: 3; color: red; text-align: right; text-transform: uppercase; letter-spacing: 6px; word-spacing: 20px; visibility: visible; cursor: wait; direction: rtl; white-space: pre } "],
  ])("with %s, the chat looks and works the same", async (_, css) => {
    const { page: clean } = await visit();
    await openChat(clean);
    await expect.poll(() => messages(clean)).toHaveLength(1);
    const { page } = await visit("/", { headers: { "content-security-policy": "" }, html: (text) => text.replace("</head>", `<style>${css}</style></head>`) });
    await openChat(page);
    await expect.poll(() => messages(page)).toHaveLength(1);
    expect(await looks(page)).toEqual(await looks(clean));
    await say(page, "How much is oven cleaning?");
    await lastMessage(page).toContain("$38");
  });

  it("with a strict CSP and Trusted Types, nothing is refused", async () => {
    const strict = `default-src 'none'; script-src 'self' ${world.line.url}; connect-src ${world.line.url}; style-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; require-trusted-types-for 'script'; trusted-types 'none'`;
    const { page } = await visit("/", { headers: { "content-security-policy": strict } });
    const refused = await page.evaluateHandle(() => {
      const found: string[] = [];
      document.addEventListener("securitypolicyviolation", (event) => found.push(`${event.violatedDirective} ${event.blockedURI}`));
      return found;
    });
    await openChat(page);
    await say(page, "How much is oven cleaning?");
    await lastMessage(page).toContain("$38");
    expect(await panel(page).evaluate((element) => getComputedStyle(element).position)).toBe("fixed");
    expect(await refused.jsonValue()).toEqual([]);
  });

  it("is not changed by the chat", async () => {
    const { page } = await visit();
    const measure = () => page.evaluate(() => [document.documentElement.scrollHeight, document.documentElement.scrollWidth, getComputedStyle(document.body).font, Object.keys(window).filter((name) => /agent|preact|zod/i.test(name))]);
    const before = await measure();
    await openChat(page);
    await say(page, "How much is oven cleaning?");
    await lastMessage(page).toContain("$38");
    expect(await measure()).toEqual(before);
  });

  it("can change of page by replacing its body, and the conversation goes on", async () => {
    const { page } = await visit();
    await openChat(page);
    await say(page, "How much is oven cleaning?");
    await lastMessage(page).toContain("$38");
    await page.evaluate(() => {
      const body = document.createElement("body");
      body.append("Another page");
      document.body = body;
    });
    await say(page, "How much is a sofa?");
    await lastMessage(page).toContain("$85");
    await page.evaluate(() => document.body.replaceChildren());
    await lastMessage(page).toContain("$85");
  });

  it("that is not in the list of the business cannot use the chat, and the visitor reads why", async () => {
    // 127.0.0.1 is another site than localhost.
    const { page } = await visit("/", { expectErrors: true });
    await page.goto(world.demo.site.replace("localhost", "127.0.0.1"));
    await openChat(page);
    await expect.poll(() => panel(page).getByRole("status").first().innerText()).toBe("This chat is not available right now.");
  });
});

describe("the server", () => {
  it("is down when the chat opens: what was written is sent once, when it comes back", async () => {
    const { page } = await visit("/", { expectErrors: true });
    world.line.cut();
    try {
      await openChat(page);
      await expect.poll(() => panel(page).getByRole("status").first().innerText()).toContain("No connection");
      await say(page, "How much is oven cleaning?");
      await expect.poll(() => panel(page).locator(".problem").innerText()).toContain("Not sent.");
      await panel(page).getByRole("button", { name: "Try again" }).click();
    } finally {
      world.line.mend();
    }
    await expect.poll(async () => (await messages(page)).at(-1), { timeout: 40_000 }).toContain("$38");
    expect((await messages(page)).filter((text) => text === "How much is oven cleaning?")).toHaveLength(1);
    expect(await panel(page).locator(".problem").count()).toBe(0);
    expect(await panel(page).getByRole("status").first().innerText()).toBe("");
  });

  it("falls in the middle of an answer: it ends whole, and once", async () => {
    const { page } = await visit("/", { expectErrors: true });
    await openChat(page);
    await say(page, "Tell me a long story");
    // It is being written.
    await panel(page).locator(".extra .text").waitFor();
    world.line.cut();
    const half = await panel(page).locator(".extra .text").innerText();
    expect(half.length).toBeLessThan(LONG.length);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    world.line.mend();
    await expect.poll(async () => (await messages(page)).at(-1), { timeout: 40_000 }).toContain("the story ends");
    expect((await messages(page)).filter((text) => text.includes("This story begins"))).toHaveLength(1);
    expect(await panel(page).locator(".extra .text").count()).toBe(0);
  });

  it("loses the answer to a message that did arrive: it is not repeated", async () => {
    const { page } = await visit("/", { expectErrors: true });
    await openChat(page);
    await expect.poll(() => messages(page)).toHaveLength(1);
    let lost = 0;
    await page.route("**/v1/widget/messages", async (route) => {
      if (lost++ > 0) return route.continue();
      await route.fetch();
      await route.abort("connectionreset");
    });
    await say(page, "How much is oven cleaning?");
    await lastMessage(page).toContain("$38");
    await expect.poll(() => lost).toBe(2);
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect(await messages(page)).toHaveLength(3);
  });
});

describe("what is written", () => {
  /** A person can write anything: it does not pass by the checks of the answers of the agent. */
  async function withPerson(page: Page) {
    await openChat(page);
    await panel(page).getByRole("button", { name: "Talk to a person" }).click();
    await expect.poll(() => panel(page).locator(".banner").innerText()).toContain("soon");
    return (await team()).take();
  }

  it("never runs as HTML, and a dangerous link is only text", async () => {
    const { page } = await visit();
    const person = await withPerson(page);
    await person.reply(`<img src=x onerror="document.title='broken'"><script>document.title='broken'</script> [press here](javascript:document.title='broken') [and here](data:text/html,<script>1</script>) **safe** [prices](https://bright-home.test/prices)`);
    await lastMessage(page).toContain("press here");
    const last = panel(page).locator(".list .text").last();
    expect(await last.innerText()).toContain('<img src=x onerror="');
    expect(await last.locator("a").evaluateAll((links) => links.map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("rel"), link.getAttribute("target")]))).toEqual([
      ["prices", "https://bright-home.test/prices", "noopener noreferrer nofollow", "_blank"],
    ]);
    expect(await last.locator("img, script").count()).toBe(0);
    expect(await last.locator("strong").innerText()).toBe("safe");
    expect(await page.title()).not.toBe("broken");
    await person.close();
  });

  it("can be very long, in one word or from right to left, and nothing leaves the panel", async () => {
    const { page } = await visit("/", { viewport: { width: 360, height: 640 } });
    const person = await withPerson(page);
    await person.reply(`${"long".repeat(100)}\n\n\`\`\`\n${"code ".repeat(50)}\n\`\`\`\n\n${LONG}`);
    await lastMessage(page).toContain("the story ends");
    await person.reply("مرحبا، كيف يمكنني مساعدتك؟ السعر $38");
    await lastMessage(page).toContain("مرحبا");
    await say(page, "שלום, תודה");
    await lastMessage(page).toContain("שלום");

    const [arabic, hebrew] = await panel(page)
      .locator(".list .text")
      .evaluateAll((all) => all.slice(-2).map((element) => getComputedStyle(element.querySelector("p") ?? element).direction));
    expect([arabic, hebrew]).toEqual(["rtl", "rtl"]);
    const scroll = panel(page).locator(".scroll");
    expect(await scroll.evaluate((area) => area.scrollWidth - area.clientWidth)).toBe(0);
    // It is at the end, where the last message is.
    expect(await scroll.evaluate((area) => area.scrollHeight - area.scrollTop - area.clientHeight)).toBeLessThan(2);

    // Whoever goes up to read stays there, and is told that there is something new.
    await scroll.evaluate((area) => void (area.scrollTop = 0));
    await person.reply("One more thing");
    await panel(page).getByRole("button", { name: "New messages" }).waitFor();
    expect(await scroll.evaluate((area) => area.scrollTop)).toBe(0);
    await panel(page).getByRole("button", { name: "New messages" }).click();
    await expect.poll(() => scroll.evaluate((area) => area.scrollHeight - area.scrollTop - area.clientHeight)).toBeLessThan(2);
    await person.close();
  });
});

describe("for everybody", () => {
  /** The rules of WCAG 2.2 AA that a program can check. */
  const faults = async (page: Page): Promise<string[]> => {
    await page.evaluate(axe.source);
    return page.evaluate(async () => {
      const { axe } = window as unknown as { axe: { run: (where: unknown, options: unknown) => Promise<{ violations: { id: string; nodes: { html: string; failureSummary?: string }[] }[] }> } };
      const { violations } = await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] });
      return violations.flatMap(({ id, nodes }) => nodes.map(({ html, failureSummary }) => `${id}: ${html.slice(0, 150)} ${failureSummary ?? ""}`));
    });
  };

  it.each(["light", "dark"] as const)("has no fault that a program can find, in %s mode", async (colorScheme) => {
    const { page } = await visit("/", { colorScheme });
    await openChat(page);
    await say(page, "How much is a deep cleaning?");
    await lastMessage(page).toContain("Which one is yours?");
    await panel(page).getByRole("button", { name: "1 source" }).click();
    expect(await faults(page)).toEqual([]);
    const background = await panel(page).evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(background).toBe(colorScheme === "dark" ? "rgb(20, 24, 29)" : "rgb(255, 255, 255)");
  });

  it("everything can be done with the keyboard, and the focus is never lost", async () => {
    const { page } = await visit();
    const focused = () => page.evaluate(() => document.activeElement?.shadowRoot?.activeElement?.getAttribute("aria-label") ?? document.activeElement?.shadowRoot?.activeElement?.textContent);
    await launcher(page).focus();
    await page.keyboard.press("Enter");
    await expect.poll(focused).toBe("Write your question");
    await page.keyboard.type("How much is oven cleaning?");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("Please");
    await page.keyboard.press("Enter");
    await lastMessage(page).toContain("$38");
    expect((await messages(page))[1]).toBe("How much is oven cleaning?\nPlease");
    await expect.poll(focused).toBe("Write your question");

    // Back to the source of the answer.
    await page.keyboard.press("Shift+Tab");
    await expect.poll(focused).toBe("1 source");
    await page.keyboard.press("Enter");
    await panel(page).locator(".source").waitFor();
    await page.keyboard.press("Escape");
    expect(await panel(page).count()).toBe(0);
    await expect.poll(focused).toBe("Open the chat");
  });

  it("on a phone, Tab does not leave the chat that covers the page", async () => {
    const { page } = await visit("/", { viewport: { width: 390, height: 780 } });
    await openChat(page);
    await expect.poll(() => messages(page)).toHaveLength(1);
    for (let press = 0; press < 25; press++) {
      await page.keyboard.press(press < 13 ? "Tab" : "Shift+Tab");
      expect(await page.evaluate(() => document.activeElement?.id)).toBe("ai-agents-widget");
    }
  });

  it("nothing moves for whoever asked for less motion", async () => {
    const { page } = await visit("/", { reducedMotion: "reduce" });
    await openChat(page);
    await say(page, "How much is oven cleaning?");
    expect(await page.evaluate(() => document.querySelector("#ai-agents-widget")?.shadowRoot?.getAnimations?.().length ?? 0)).toBe(0);
  });

  it("a screen reader hears each answer once, and not word by word", async () => {
    const { page } = await visit();
    await openChat(page);
    await say(page, "Tell me a long story");
    await panel(page).locator(".extra .text").waitFor();
    expect(await panel(page).locator(".extra .row").getAttribute("aria-hidden")).toBe("true");
    expect(await panel(page).getByRole("log").innerText()).not.toContain("This story begins");
    await expect.poll(() => panel(page).getByRole("log").innerText(), { timeout: 30_000 }).toContain("the story ends");
  });
});
