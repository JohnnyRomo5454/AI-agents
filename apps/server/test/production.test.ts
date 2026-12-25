import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { brightHome, createBusiness, readConfig, start } from "../src/index.ts";
import { createWorld, SITE } from "./world.ts";

describe("a variable written wrong", () => {
  const real = { DATABASE_URL: "postgres://localhost/demo", SERVER_SECRET: "an-invented-secret-of-the-server-to-test" };

  it.each([
    [{ DATABSE_URL: "postgres://localhost/demo" }, "DATABASE_URL"],
    [{ DATABASE_URI: "postgres://localhost/demo" }, "DATABASE_URL"],
    [{ database_url: "postgres://localhost/demo" }, "DATABASE_URL"],
    [{ DATABASE_URL: "postgres://localhost/demo", SERVER_SECERT: real.SERVER_SECRET }, "SERVER_SECRET"],
    [{ ...real, SECURE_COOKIE: "false" }, "SECURE_COOKIES"],
    [{ ...real, MODEL_PROVIDERS: "claude" }, "MODEL_PROVIDER"],
    [{ ...real, ANTHROPIC_APIKEY: "sk-ant-api03-EXAMPLE" }, "ANTHROPIC_API_KEY"],
  ])("stops the program and says which one was meant: %o", (env, wanted) => {
    expect(() => readConfig(env)).toThrow(`Is it ${wanted}, written wrong?`);
  });

  it("never says the value", () => {
    expect(() => readConfig({ SERVER_SECERT: "a-secret-that-must-not-be-printed", DATABASE_URL: real.DATABASE_URL })).toThrow(
      /^(?!.*a-secret-that-must-not-be-printed)/,
    );
  });

  it("leaves alone the variables that are of the system or of another program", () => {
    const system = { PATH: "/usr/bin", HOME: "/root", SHELL: "/bin/bash", LANG: "C.UTF-8", TERM: "xterm", HOSTNAME: "one", NODE_ENV: "production", POSTGRES_PASSWORD: "x", DATABASE_PRIVATE_URL: "x" };
    expect(readConfig({ ...system, ...real }).DATABASE_URL).toBe(real.DATABASE_URL);
    // With the right one set, a similar one of somebody else does no harm.
    expect(() => readConfig({ ...real, DATABASE_URI: "x" })).not.toThrow();
  });

  it("is also said when the program is started for real", () => {
    const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
    const run = spawnSync(process.execPath, [main], { env: { PATH: process.env.PATH, DATABASE_URL: real.DATABASE_URL, SERVER_SECERT: real.SERVER_SECRET }, encoding: "utf8", timeout: 60_000 });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Is it SERVER_SECRET, written wrong?");
    expect(run.stderr).not.toContain(real.SERVER_SECRET);
  }, 90_000);

  it("a variable that is missing is named", () => {
    expect(() => readConfig({ DATABASE_URL: real.DATABASE_URL })).toThrow("SERVER_SECRET is missing");
  });
});

describe("the first day of a business", () => {
  const juniper = { id: "juniper-dental", name: "Juniper Dental", about: "A dental clinic on Alder Street that opens from Monday to Friday.", ownerName: "Ana Ruiz", ownerEmail: "owner@juniper-dental.test", site: "https://juniper-dental.test/contact" };

  it("its owner can come in, and its chat answers from what was said about it", async () => {
    const world = await createWorld({}, brightHome);
    const created = await createBusiness(world.assembly, juniper);
    await world.worker.runDue();
    const login = await world.request("/v1/panel/login", world.json({ business: juniper.id, email: juniper.ownerEmail, password: created.password }));
    expect(login.status).toBe(200);
    expect(await login.json()).toMatchObject({ user: { name: "Ana Ruiz", role: "owner" } });

    const session = (await (await world.request("/v1/widget/session", world.json({ key: created.widgetKey }, { origin: "https://juniper-dental.test" }))).json()) as { token: string };
    const headers = { authorization: `Bearer ${session.token}`, origin: "https://juniper-dental.test" };
    await world.request("/v1/widget/messages", world.json({ id: "m1", text: "What street is the dental clinic on?" }, headers));
    await world.run();
    expect(await (await world.request("/v1/widget/conversation", { headers })).text()).toContain("Alder Street");
    // Only on its own site.
    expect((await world.request("/v1/widget/session", world.json({ key: created.widgetKey }, { origin: SITE }))).status).toBe(403);
  });

  /** What the assistant said, and how the conversation ended. */
  async function askForAQuote(world: Awaited<ReturnType<typeof createWorld>>, key: string): Promise<{ said: string; status: string }> {
    await world.worker.runDue();
    const session = (await (await world.request("/v1/widget/session", world.json({ key }, { origin: "https://juniper-dental.test" }))).json()) as { token: string };
    const headers = { authorization: `Bearer ${session.token}`, origin: "https://juniper-dental.test" };
    for (const [index, text] of ["I want a quote for a cleaning", "I'm Laura Gómez, 512-555-0142", "yes"].entries()) {
      await world.request("/v1/widget/messages", world.json({ id: `m${index}`, text }, headers));
      await world.run();
    }
    const { status, messages } = (await (await world.request("/v1/widget/conversation", { headers })).json()) as { status: string; messages: { author: string; text: string }[] };
    return { status, said: messages.filter(({ author }) => author === "agent").map(({ text }) => text).join("\n") };
  }

  it("a request that no CRM would receive is never said to be sent: a person is called", async () => {
    const world = await createWorld({}, brightHome);
    const created = await createBusiness(world.assembly, juniper);
    const { said, status } = await askForAQuote(world, created.widgetKey);
    expect(said).not.toMatch(/has your request|send your request/);
    expect(status).toBe("waiting_human");
  });

  it("an assistant that was installed asking for the CRM does not say it either", async () => {
    const world = await createWorld({}, brightHome);
    const created = await createBusiness(world.assembly, juniper);
    await world.runtime.storage.forServer(juniper.id as never, async ({ agents }) => {
      const saved = await agents.get("support");
      if (saved === null) throw new Error("It was not created");
      const { version: _version, tenantId: _tenantId, ...blueprint } = saved;
      await agents.save({ ...blueprint, tools: ["search_knowledge", "check_order_or_job", "create_lead"] });
    });
    const conversation = await askForAQuote(world, created.widgetKey);
    expect(conversation.said).toContain("Do you confirm?");
    expect(conversation.said).not.toMatch(/has your request/);
  });

  it("done twice changes nothing: the same key, and the password of the first time", async () => {
    const world = await createWorld({}, brightHome);
    const first = await createBusiness(world.assembly, juniper);
    await world.runtime.storage.changeTenant("juniper-dental" as never, { dailyBudgetUsd: 9 });
    const again = await createBusiness(world.assembly, juniper);
    expect(again).toEqual({ widgetKey: first.widgetKey });
    expect((await world.runtime.storage.getTenant("juniper-dental" as never))?.dailyBudgetUsd).toBe(9);
    expect((await world.request("/v1/panel/login", world.json({ business: juniper.id, email: juniper.ownerEmail, password: first.password }))).status).toBe(200);
  });

  it("refuses what is not complete", async () => {
    const world = await createWorld({}, brightHome);
    await expect(createBusiness(world.assembly, { ...juniper, id: "Juniper Dental" })).rejects.toThrow("lower case");
    await expect(createBusiness(world.assembly, { ...juniper, ownerEmail: "" })).rejects.toThrow("ownerEmail");
  });
});

describe("a worker on its own", () => {
  it("says whether it is well on its own port", async () => {
    const url = process.env.DATABASE_URL;
    // Without a database there is no worker apart.
    const running = await start(readConfig(url === undefined ? { PORT: "0", LOG_LEVEL: "error" } : { DATABASE_URL: url, SERVER_SECRET: "an-invented-secret-of-the-server-to-test", ROLE: "worker", HEALTH_PORT: "0", LOG_LEVEL: "error" }));
    try {
      const health = running.healthUrl ?? running.url ?? "";
      expect(await (await fetch(`${health}/health`)).json()).toEqual({ ok: true });
      expect((await fetch(`${health}/ready`)).status).toBe(200);
    } finally {
      await running.stop();
    }
  }, 60_000);
});

describe("an answer that is written", () => {
  it("leaves at once, also with other customers of the business still waiting for theirs", async () => {
    const world = await createWorld();
    const [first, second, third] = [await world.visitor(), await world.visitor(), await world.visitor()];
    await first.say("m1", "Hello");
    await second.say("m1", "Good morning");
    await third.say("m1", "Good afternoon");
    let release = (): void => undefined;
    const slow = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    // The model answers the first customer, and takes long with the others.
    world.model.before = async () => {
      if (++calls > 1) await slow;
    };
    world.clock.advance(world.runtime.settings.debounceMs);
    const answering = world.worker.runDue();
    await expect.poll(() => calls, { timeout: 20_000 }).toBe(2);

    const sender = world.assembly.createSendWorker();
    await sender.runDue();
    expect((await first.conversation()).messages.map(({ author }) => author)).toEqual(["customer", "agent"]);
    release();
    await answering;
  });
});
