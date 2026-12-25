/**
 * The panel in a real Chromium, on the server of the demo with its two invented businesses. The screenshots of
 * every screen, on a computer and on a phone, stay in `.data/screenshots/panel`.
 */
import { AppError, type TenantId } from "@ai-agents/contracts";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import axe from "axe-core";
import { chromium, devices, type Browser, type BrowserContextOptions, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { createBusiness } from "@ai-agents/server";
import { buildPanel } from "../demo/build.ts";
import { openWorld, type World } from "../demo/world.ts";

/** Some machines have one already. Otherwise: `npx playwright install chromium`. */
const INSTALLED = "/opt/pw-browsers/chromium";
const SHOTS = join(import.meta.dirname, "../../../.data/screenshots/panel");

let browser: Browser;
let world: World;
let url: string;
let stop: () => Promise<void>;
let built: string;

beforeAll(async () => {
  built = await mkdtemp(join(tmpdir(), "panel-"));
  const panel = await buildPanel(built);
  world = await openWorld({ serverSecret: "a-secret-of-the-server-only-for-these-tests", logLevel: "error" });
  ({ url, stop } = await world.serve(0, panel));
  browser = await chromium.launch(existsSync(INSTALLED) ? { executablePath: INSTALLED } : {});
  await mkdir(SHOTS, { recursive: true });
}, 240_000);

afterAll(async () => {
  await browser?.close();
  await stop?.();
  await world?.close();
  await rm(built, { recursive: true, force: true });
});

type Account = "Bright Home · Owner" | "Bright Home · Team member" | "Bright Home · View only" | "Harbor Dental · Owner";

/** Somebody with their own browser, signed in. What the page complains about fails the test. */
async function signIn(account: Account, { expected = [], ...options }: BrowserContextOptions & { expected?: number[] } = {}): Promise<Page> {
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1360, height: 860 }, ...options });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) problems.push(message.text());
  });
  page.on("response", (response) => {
    // Before signing in, asking who is there is answered with 401.
    const isAskingWho = response.status() === 401 && response.url().endsWith("/v1/panel/me");
    if (response.status() >= 400 && !isAskingWho && !expected.includes(response.status())) problems.push(`${response.status()} ${response.url()}`);
  });
  onTestFinished(async () => {
    await context.close();
    expect(problems).toEqual([]);
  });
  await page.goto(`${url}/panel/`);
  await page.getByRole("button", { name: account }).click();
  await page.getByTestId("stat-conversations").waitFor();
  return page;
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(`${url}/panel${path}`);
  await page.locator("h1").waitFor();
  await expect.poll(() => page.locator(".skeleton").count()).toBe(0);
}

async function accessibility(page: Page): Promise<string[]> {
  await page.evaluate(axe.source);
  return page.evaluate(async () => {
    const { axe: checker } = window as unknown as { axe: { run: (where: unknown, options: unknown) => Promise<{ violations: { id: string; nodes: { html: string }[] }[] }> } };
    const { violations } = await checker.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] });
    return violations.map(({ id, nodes }) => `${id}: ${nodes.slice(0, 3).map(({ html }) => html.slice(0, 160)).join(" | ")}`);
  });
}

const rows = async <Row>(sql: string, ...params: unknown[]): Promise<Row[]> => world.db.transaction(async (tx) => (await tx.query<Row>(sql, params)).rows);

interface Screen {
  name: string;
  path: string;
  /** What to do before looking: open the first of a list, for example. */
  then?: (page: Page) => Promise<void>;
}

const first = (selector: string, wait: string) => async (page: Page) => {
  await page.locator(selector).first().click();
  await page.locator(wait).first().waitFor();
};

const SCREENS: Screen[] = [
  { name: "home", path: "/" },
  { name: "inbox", path: "/inbox" },
  { name: "conversation", path: "/inbox?view=waiting", then: first(".list .item", ".messages .bubble") },
  { name: "approval", path: "/inbox?view=approvals", then: first(".list .item", ".approval") },
  { name: "documents", path: "/documents" },
  { name: "document", path: "/documents?status=needs_review", then: first("table a", ".pdf-page .mark, .page-image") },
  { name: "knowledge", path: "/knowledge" },
  { name: "unanswered", path: "/knowledge?tab=unanswered" },
  { name: "assistants", path: "/agents" },
  { name: "assistant", path: "/agents/support" },
  { name: "calls", path: "/calls", then: first(".list .item", ".timeline li") },
  { name: "costs", path: "/costs" },
  { name: "settings", path: "/settings" },
  { name: "team", path: "/settings?tab=team" },
  { name: "channels", path: "/settings?tab=channels" },
  { name: "accounts", path: "/settings?tab=accounts" },
];

describe("every screen", () => {
  it.each([
    { size: "computer", options: {} },
    { size: "computer-dark", options: { colorScheme: "dark" as const, locale: "es-MX" } },
    { size: "phone", options: { ...devices["iPhone 13"], defaultBrowserType: undefined } },
  ])(
    "on a $size: fits, can be read by a screen reader and leaves its screenshot",
    async ({ size, options }) => {
      const context = options as BrowserContextOptions;
      const page = await signIn(context.locale === "es-MX" ? ("Bright Home · Dueño" as Account) : "Bright Home · Owner", context);
      const problems: string[] = [];
      for (const screen of SCREENS) {
        await open(page, screen.path);
        await screen.then?.(page);
        await expect.poll(() => page.locator(".skeleton").count()).toBe(0);
        await page.screenshot({ path: join(SHOTS, `${size}-${screen.name}.png`) });
        const wider = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (wider > 0) problems.push(`${screen.name} is ${wider}px wider than the screen`);
        problems.push(...(await accessibility(page)).map((violation) => `${screen.name}: ${violation}`));
      }
      expect(problems).toEqual([]);
    },
    180_000,
  );
});

describe("the numbers of the home screen", () => {
  it("are the ones of the database, and each one leads to its list", async () => {
    const page = await signIn("Bright Home · Owner");
    // The last 30 days: today and the 29 before it, by the calendar in UTC.
    const since = "(date_trunc('day', now() at time zone 'utc') - interval '29 days') at time zone 'utc'";
    const [counted] = await rows<{ conversations: number; unanswered: number; cost: string }>(
      `select (select count(*)::int from conversations where tenant_id = 'bright-home' and created_at >= ${since}) as conversations,
              (select count(distinct topic)::int from unanswered_questions where tenant_id = 'bright-home' and resolved_at is null and asked_at >= ${since}) as unanswered,
              (select sum(cost_usd) from costs where tenant_id = 'bright-home' and at >= ${since}) as cost`,
    );
    const shown = async (key: string) => (await page.getByTestId(`stat-${key}`).textContent()) ?? "";
    expect(await shown("conversations")).toBe(String(counted?.conversations));
    expect(await shown("unanswered")).toBe(String(counted?.unanswered));
    expect(Number((await shown("cost")).replace("$", ""))).toBeCloseTo(Number(counted?.cost), 2);

    const cost = await shown("cost");
    await page.getByTestId("stat-cost").click();
    await expect.poll(() => page.getByTestId("costs-total").textContent()).toBe(cost);

    await open(page, "/");
    const passed = Number(await shown("passed"));
    await page.getByTestId("stat-passed").click();
    await expect.poll(() => page.locator(".list li").count()).toBe(passed);

    await open(page, "/");
    await page.getByTestId("stat-unanswered").click();
    await expect.poll(() => page.locator(".topics li").count()).toBe(counted?.unanswered);
  });
});

describe("somebody who can only look", () => {
  it("is offered nothing to change, and the server refuses it anyway", async () => {
    const page = await signIn("Bright Home · View only", { expected: [403] });
    await open(page, "/inbox?view=approvals");
    await first(".list .item", ".approval")(page);
    for (const name of ["Approve", "Reject", "Take over", "Send", "Close"]) expect(await page.getByRole("button", { name, exact: true }).count(), name).toBe(0);
    await open(page, "/documents?status=needs_review");
    await first("table a", ".field-list input")(page);
    for (const name of ["Approve", "Reject", "Save corrections"]) expect(await page.getByRole("button", { name, exact: true }).count(), name).toBe(0);
    expect(await page.locator(".field-list input.value").first().getAttribute("readonly")).not.toBeNull();
    await open(page, "/knowledge");
    expect(await page.getByRole("button", { name: "Upload a file" }).count()).toBe(0);
    await open(page, "/agents/support");
    expect(await page.getByRole("button", { name: "Publish", exact: true }).count()).toBe(0);
    await open(page, "/settings");
    await page.getByText("You don't have access to this").waitFor();
    expect(await page.getByRole("link", { name: "Settings" }).count()).toBe(0);

    // With their own cookie and token, straight to the API.
    const status = await page.evaluate(async () => {
      const { csrfToken } = (await (await fetch("/v1/panel/me")).json()) as { csrfToken: string };
      const response = await fetch("/v1/panel/settings", { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": csrfToken }, body: JSON.stringify({ name: "Mine now", retentionDays: null }) });
      return response.status;
    });
    expect(status).toBe(403);
  });
});

describe("an account of another system", () => {
  it("is connected in two clicks, and every screen says when it stops working", async () => {
    const page = await signIn("Bright Home · Owner");
    const row = page.locator("li", { hasText: "Google Calendar and Sheets" });
    await open(page, "/settings?tab=accounts");
    await page.getByRole("button", { name: "Connect Google Calendar and Sheets", exact: true }).click();
    await row.getByText("Connected", { exact: true }).waitFor();
    expect(page.url()).toBe(`${url}/panel/settings?tab=accounts`);

    // The business takes the app away from its Google account, and the next thing to do there finds out.
    world.oauth.revoke();
    const session = world.assembly.runtime.connections?.session("google");
    await expect(
      session?.use("bright-home" as TenantId, async (token) => {
        if (token !== world.oauth.access()) throw new AppError("unauthorized", "Not let in");
      }),
    ).rejects.toMatchObject({ code: "unauthorized" });

    await open(page, "/");
    const banner = page.getByRole("alert").filter({ hasText: "stopped letting us in" });
    await banner.waitFor();
    expect(await accessibility(page)).toEqual([]);
    await page.screenshot({ path: join(SHOTS, "computer-account-expired.png") });
    await banner.getByRole("link", { name: "Connect again" }).click();
    await page.getByRole("button", { name: "Connect Google Calendar and Sheets", exact: true }).click();
    await row.getByText("Connected", { exact: true }).waitFor();
    await expect.poll(() => banner.count()).toBe(0);
    await page.getByRole("button", { name: "Disconnect Google Calendar and Sheets" }).click();
    await row.getByText("Not connected").waitFor();
  });
});

describe("changing of business", () => {
  it("leaves nothing of the one before on the screen or in memory", async () => {
    const page = await signIn("Bright Home · Owner");
    await open(page, "/inbox");
    const names = await page.locator(".list .item strong").allTextContents();
    await page.getByRole("button", { name: "Switch business" }).click();
    await page.getByRole("button", { name: "Harbor Dental · Owner" }).waitFor();
    // On the way to the other one, not even for an instant.
    await page.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { seen });
      new MutationObserver(() => {
        if (document.querySelector(".shell")?.textContent?.includes("Bright Home") === true) seen.push("Bright Home");
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await page.getByRole("button", { name: "Harbor Dental · Owner" }).click();
    await page.getByTestId("stat-conversations").waitFor();
    for (const link of ["Inbox", "Documents", "Knowledge", "Calls", "Settings"]) {
      await page.getByRole("link", { name: link, exact: true }).click();
      await expect.poll(() => page.locator(".skeleton").count()).toBe(0);
    }
    expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);
    expect(names.length).toBeGreaterThan(0);
    expect(await page.locator("body").textContent()).not.toContain("JOB-");
  });
});

describe("the first day of a business", () => {
  it("shows its owner what to do first, and no chart of nothing", async () => {
    const { password } = await createBusiness(world.assembly, {
      id: "juniper-dental",
      name: "Juniper Dental",
      about: "A dental clinic on Alder Street that opens from Monday to Friday.",
      ownerName: "Ana Ruiz",
      ownerEmail: "ana@juniper-dental.test",
      site: "https://juniper-dental.test",
    });
    const context = await browser.newContext({ locale: "en-US", viewport: { width: 1360, height: 860 } });
    onTestFinished(() => context.close());
    const page = await context.newPage();
    await page.goto(`${url}/panel/`);
    await page.getByLabel("Business").fill("juniper-dental");
    await page.getByLabel("Email").fill("ana@juniper-dental.test");
    await page.getByLabel("Password").fill(password ?? "");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("heading", { name: "Three steps to your first conversation" }).waitFor();
    expect(await page.locator(".who").innerText()).toContain("Ana Ruiz");
    expect(await page.locator(".chart").count()).toBe(0);
    expect(await accessibility(page)).toEqual([]);
    await page.screenshot({ path: join(SHOTS, "computer-first-day.png") });
    for (const [step, screen] of [
      ["Upload what your assistant should know", "Knowledge"],
      ["Try it before your customers do", "Assistants"],
      ["Put the chat on your website", "Settings"],
    ] as const) {
      await open(page, "/");
      await page.getByRole("link", { name: step }).click();
      await page.getByRole("heading", { level: 1, name: screen }).waitFor();
    }
    await page.getByText("Paste this line before the end of the page:").waitFor();
    await open(page, "/costs");
    await page.getByText("Nothing was spent in this period.").waitFor();
  });
});

describe("a forgotten password", () => {
  it("is replaced by the owner, and changed by its person from a phone", async () => {
    const owner = await signIn("Harbor Dental · Owner");
    await open(owner, "/settings");
    await owner.getByRole("tab", { name: "Team" }).click();
    await owner.getByRole("button", { name: "Add a person" }).click();
    await owner.getByLabel("Name").fill("Noa");
    await owner.getByLabel("Email").fill("noa@harbor-dental.test");
    await owner.getByRole("button", { name: "Add", exact: true }).click();
    const first = await owner.locator(".secret code").innerText();
    await owner.getByRole("dialog").getByRole("button", { name: "Close" }).last().click();

    await owner.getByRole("button", { name: "New password: Noa" }).click();
    await owner.getByRole("dialog").getByRole("button", { name: "New password" }).click();
    const second = await owner.locator(".secret code").innerText();
    expect(second).not.toBe(first);
    expect(await accessibility(owner)).toEqual([]);

    const context = await browser.newContext({ ...devices["iPhone 13"], locale: "es-ES" });
    onTestFinished(() => context.close());
    const noa = await context.newPage();
    const enter = async (password: string) => {
      await noa.goto(`${url}/panel/`);
      await noa.getByLabel("Negocio").fill("harbor-dental");
      await noa.getByLabel("Correo").fill("noa@harbor-dental.test");
      await noa.getByLabel("Contraseña").fill(password);
      await noa.getByRole("button", { name: "Entrar", exact: true }).click();
    };
    await enter(first);
    await noa.getByText("El negocio, el correo o la contraseña no son correctos").waitFor();
    // What was typed stays, to correct it.
    expect(await noa.getByLabel("Correo").inputValue()).toBe("noa@harbor-dental.test");
    await enter(second);
    await noa.getByTestId("stat-conversations").waitFor();
    await noa.getByRole("button", { name: "Menú" }).click();
    await noa.getByRole("button", { name: "Cambiar contraseña" }).click();
    const dialog = noa.getByRole("dialog");
    const change = async (current: string, next: string, again = next) => {
      await dialog.getByLabel("Contraseña actual").fill(current);
      await dialog.getByLabel("Contraseña nueva", { exact: true }).fill(next);
      await dialog.getByLabel("Repite la contraseña nueva").fill(again);
      await dialog.getByRole("button", { name: "Cambiar contraseña" }).click();
    };
    await change(second, "una frase bien larga", "otra frase distinta");
    expect(await dialog.getByRole("alert").innerText()).toContain("Las dos no son iguales.");
    await change("no es esta", "una frase bien larga");
    await dialog.getByText("La contraseña actual no es correcta").waitFor();
    expect(await accessibility(noa)).toEqual([]);
    await noa.screenshot({ path: join(SHOTS, "phone-change-password.png") });
    await change(second, "una frase bien larga");
    await dialog.getByText("Listo. Tus otras sesiones se cerraron.").waitFor();
    await context.clearCookies();
    await enter("una frase bien larga");
    await noa.getByTestId("stat-conversations").waitFor();
  });

  it("does not touch the accounts that everybody uses in the demo", async () => {
    const page = await signIn("Bright Home · View only", { expected: [403, 409] });
    await page.getByRole("button", { name: "Change password" }).click();
    await page.getByLabel("Current password").fill("whatever it is");
    await page.getByLabel("New password", { exact: true }).fill("a much better one");
    await page.getByLabel("Repeat the new password").fill("a much better one");
    await page.getByRole("dialog").getByRole("button", { name: "Change password" }).click();
    await page.getByText("The accounts of the demo keep their password").waitFor();
  });
});

describe("two people at the same time", () => {
  it("never both answer the same conversation without knowing", async () => {
    const [owner, team] = await Promise.all([signIn("Bright Home · Owner", { expected: [409] }), signIn("Bright Home · Team member")]);
    await open(owner, "/inbox?view=waiting");
    await owner.locator(".list .item").first().click();
    await owner.getByRole("button", { name: "Take over" }).click();
    await owner.getByText("You are attending").waitFor();

    await team.goto(owner.url());
    await team.getByText("Dana Ruiz is attending").first().waitFor();
    expect(await team.getByRole("textbox", { name: "Your reply" }).isDisabled()).toBe(true);
    await team.getByRole("button", { name: "Take it from Dana Ruiz" }).click();
    await team.getByRole("dialog").getByRole("button", { name: "Take over" }).click();
    await team.getByText("You are attending").waitFor();

    // The owner still has the old screen for an instant: what they send then is refused, or the box is already closed.
    const box = owner.getByRole("textbox", { name: "Your reply" });
    if (await box.isEnabled()) {
      await box.fill("We are both here");
      await owner.getByRole("button", { name: "Send" }).click({ timeout: 2000 }).catch(() => undefined);
    }
    await owner.getByText("Marta Vega is attending").first().waitFor();
    const sent = await rows("select 1 from messages where text = 'We are both here'");
    expect(sent).toEqual([]);
  });

  it("never overwrite each other in the same document", async () => {
    const [owner, team] = await Promise.all([signIn("Bright Home · Owner", { expected: [409] }), signIn("Bright Home · Team member", { expected: [409] })]);
    await open(owner, "/documents?status=needs_review");
    await owner.locator("table a").first().click();
    await owner.locator(".field-list input.value").first().waitFor();
    await team.goto(owner.url());
    const field = (page: Page) => page.locator(".field-list input.value").first();
    await field(team).fill("Written by Marta");
    await field(owner).fill("Written by Dana");
    await owner.getByRole("button", { name: "Save corrections" }).click();
    await team.getByText("Somebody else changed this document").waitFor();
    await team.getByRole("button", { name: "Save corrections" }).click();
    await team.getByRole("alert").filter({ hasText: "changed after you saw it" }).waitFor();
    await team.getByRole("button", { name: "Discard changes" }).click();
    await expect.poll(() => field(team).inputValue()).toBe("Written by Dana");
  });
});

describe("a conversation on a phone", () => {
  it("is taken, answered and given back to the assistant", async () => {
    const page = await signIn("Bright Home · Owner", { ...devices["iPhone 13"] });
    await open(page, "/inbox?view=waiting");
    await page.locator(".list .item").first().click();
    await page.getByRole("button", { name: "Take over" }).click();
    await page.getByText("You are attending").waitFor();
    await page.getByRole("textbox", { name: "Your reply" }).fill("Hello, this is Dana. How can I help?");
    await page.getByRole("button", { name: "Send" }).click();
    await page.locator(".messages").getByText("Hello, this is Dana. How can I help?").waitFor();
    await expect.poll(() => page.getByRole("textbox", { name: "Your reply" }).inputValue()).toBe("");
    await page.getByRole("button", { name: "Give back to the assistant" }).click();
    await page.getByText("Take over to write to the customer.").waitFor();
    expect(await rows("select 1 from messages where text = 'Hello, this is Dana. How can I help?'")).toHaveLength(1);
  });
});

describe("a document", () => {
  it("is corrected and approved with the keyboard, showing where each value was read", async () => {
    const page = await signIn("Bright Home · Owner");
    await open(page, "/documents?status=needs_review");
    await page.getByRole("link", { name: "contract-ambiguous-date.pdf" }).click();
    // The first field in doubt has the focus, and its words are marked on the page.
    await page.getByTestId("evidence-mark").first().waitFor();
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("field-startDate");
    await page.keyboard.type("2026-04-03");
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("field-endDate");
    await page.keyboard.type("2026-09-04");
    await page.keyboard.press("Control+Enter");
    // Approving is offered once the corrections are saved and nothing is in doubt.
    await expect.poll(() => page.getByRole("button", { name: "Approve" }).isEnabled()).toBe(true);
    await page.keyboard.press("Control+Shift+Enter");
    await page.locator(".badge.good", { hasText: /Approved|Sent/ }).first().waitFor();
  });
});

describe("an approval", () => {
  it("shows exactly what will be done, and runs after the yes", async () => {
    const page = await signIn("Bright Home · Owner");
    await open(page, "/inbox?view=approvals");
    await first(".list .item", ".approval")(page);
    const exact = await page.locator(".approval .exact").textContent();
    expect(exact).toContain("Amount (USD)");
    expect(exact).toContain("@example.test");
    await page.getByRole("button", { name: "Approve" }).click();
    await page.locator(".messages").getByText(/quote is on its way|cotización por escrito va en camino/).waitFor();
    await expect.poll(() => page.locator(".approval").count()).toBe(0);
  });
});

describe("an assistant", () => {
  it("is tried, checked against its test cases, published and taken back", async () => {
    const page = await signIn("Bright Home · Owner");
    await open(page, "/agents/support");
    const tone = page.getByRole("textbox", { name: "Tone" });
    await tone.fill("Short and friendly.");
    await page.locator(".try input").fill("What time do you open on Saturdays?");
    await page.locator(".try input").press("Enter");
    await page.locator(".try .message.agent").getByText(/9:00/).waitFor();
    await page.getByRole("button", { name: "Publish", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading", { name: "Test cases" }).waitFor({ timeout: 90_000 });
    await dialog.getByRole("button", { name: /^Publish/ }).click();
    await page.getByText("Published: Version 2").waitFor();
    await page.getByRole("tab", { name: "Versions" }).click();
    await page.getByRole("button", { name: "Publish this version again" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Publish", exact: true }).click();
    await page.getByText("Published: Version 3").waitFor();
    expect(await page.getByRole("tab", { name: "Versions" }).count()).toBe(1);
  }, 150_000);
});

describe("an unanswered question", () => {
  it("gets its answer and leaves the list", async () => {
    const page = await signIn("Bright Home · Owner");
    await open(page, "/knowledge?tab=unanswered");
    const before = await page.locator(".topics li").count();
    await page.getByRole("button", { name: "Add the answer" }).first().click();
    await page.getByRole("textbox", { name: "Answer" }).fill("Yes, we clean swimming pools on Fridays for $60.");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => page.locator(".topics li").count()).toBe(before - 1);
    // Without choosing anything, it goes where the assistant reads.
    const saved = await rows<{ collection: string }>("select collection from knowledge_documents where tenant_id = 'bright-home' order by created_at desc limit 1");
    expect(saved).toEqual([{ collection: "public" }]);
  });
});

describe("a thousand conversations", () => {
  it("open at once, scroll without stalling and can all be reached", async () => {
    const { storage } = world.assembly.runtime;
    await storage.forTenant("bright-home" as never, async (store) => {
      for (let index = 0; index < 1000; index++) {
        const conversation = await store.conversations.create({
          channel: "web",
          agentId: "support",
          agentVersion: 1,
          customer: { channelUserId: `bulk-${index}`, name: `Bulk visitor ${index}` },
          language: "en",
          status: "ai",
        });
        await store.messages.add({ conversationId: conversation.id, author: "customer", text: `Question number ${index}`, citations: [], externalId: `bulk-${index}` });
      }
    });
    const [total] = await rows<{ count: number }>("select count(*)::int as count from conversations where tenant_id = 'bright-home'");

    const page = await signIn("Bright Home · Owner");
    await open(page, "/inbox");
    const items = page.locator(".list li");
    // Only a page of them is in the document at first.
    await expect.poll(() => items.count()).toBe(50);

    const scroller = page.getByTestId("conversation-scroll");
    await expect
      .poll(
        async () => {
          await scroller.evaluate((element) => element.scrollTo(0, element.scrollHeight));
          return items.count();
        },
        { timeout: 90_000, interval: 50 },
      )
      .toBe(total?.count);

    // With all of them there, moving through the list still draws frames at once.
    const slowest = await scroller.evaluate(async (element) => {
      const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
      let worst = 0;
      let last = await frame();
      for (let step = 0; step < 40; step++) {
        element.scrollTop = (element.scrollHeight / 40) * step;
        const now = await frame();
        worst = Math.max(worst, now - last);
        last = now;
      }
      return worst;
    });
    expect(slowest).toBeLessThan(250);
  }, 150_000);
});
