import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readConfig, readPanel, start } from "../src/index.ts";

describe("the configuration of the accounts to connect", () => {
  const app = { GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret" };

  it("asks for the two halves of an app, and for where the panel is", () => {
    expect(() => readConfig({ GOOGLE_CLIENT_ID: "client-id" })).toThrow("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET go together");
    expect(() => readConfig({ INTUIT_CLIENT_SECRET: "client-secret" })).toThrow("INTUIT_CLIENT_ID and INTUIT_CLIENT_SECRET go together");
    expect(() => readConfig(app)).toThrow("PUBLIC_URL is missing");
  });

  it("offers in the panel the providers that have an app, with the way back to the panel", async () => {
    const running = await start(readConfig({ ...app, PUBLIC_URL: "https://panel.bright-home.test", PORT: "0", LOG_LEVEL: "error" }));
    try {
      const { url = "", demo } = running;
      const login = await fetch(`${url}/v1/panel/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(demo?.owner) });
      const { csrfToken } = (await login.json()) as { csrfToken: string };
      const headers = { cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "", "x-csrf-token": csrfToken, "content-type": "application/json" };
      const list = await (await fetch(`${url}/v1/panel/connections`, { headers })).json();
      expect(list).toEqual({ connections: [{ provider: "google", status: "disconnected" }] });
      const started = (await (await fetch(`${url}/v1/panel/connections/start`, { method: "POST", headers, body: JSON.stringify({ provider: "google" }) })).json()) as { url: string };
      expect(new URL(started.url).searchParams.get("redirect_uri")).toBe("https://panel.bright-home.test/panel/connected");
    } finally {
      await running.stop();
    }
  }, 60_000);
});

describe("starting the programs", () => {
  it("starts everything without accounts, converses over HTTP and stops", async () => {
    const running = await start(readConfig({ PORT: "0", LOG_LEVEL: "error" }));
    const { url = "", demo } = running;
    try {
      const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${url}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
      const session = (await (await post("/v1/widget/session", { key: demo?.widgetKey }, { origin: url })).json()) as { token: string };
      const authorization = { authorization: `Bearer ${session.token}` };
      await post("/v1/widget/messages", { id: "m1", text: "How much is the oven cleaning?" }, authorization);

      await expect
        .poll(async () => JSON.stringify(await (await fetch(`${url}/v1/widget/conversation`, { headers: authorization })).json()), { timeout: 20_000, interval: 200 })
        .toContain("Oven cleaning: $38");
      // An open stream does not keep the server from stopping.
      const stream = await fetch(`${url}/v1/widget/events`, { headers: authorization });
      await running.stop();
      await expect(stream.text()).resolves.toContain("event: message");
    } finally {
      await running.stop();
    }
  }, 60_000);

  it("gives the built panel at /panel/, and its page for the addresses inside it", async () => {
    const folder = await mkdtemp(join(tmpdir(), "panel-"));
    await mkdir(join(folder, "assets"));
    await writeFile(join(folder, "index.html"), "<title>Panel</title>");
    await writeFile(join(folder, "assets", "app.js"), "export {};");
    const running = await start(readConfig({ PORT: "0", LOG_LEVEL: "error" }), { panel: (await readPanel(folder)) ?? new Map() });
    try {
      const get = (path: string) => fetch(`${running.url}${path}`);
      expect(await (await get("/panel/inbox")).text()).toBe("<title>Panel</title>");
      expect((await get("/panel/assets/app.js")).headers.get("content-type")).toContain("javascript");
      expect((await get("/panel/assets/gone.js")).status).toBe(404);
      expect((await get("/panel")).url).toContain("/panel/");
      expect(await readPanel(join(folder, "assets"))).toBeUndefined();
    } finally {
      await running.stop();
      await rm(folder, { recursive: true, force: true });
    }
  }, 60_000);

  it.each([
    [{ ROLE: "worker" }, "DATABASE_URL"],
    [{ DATABASE_URL: "postgres://localhost/demo" }, "SERVER_SECRET"],
    [{ PORT: "seventy" }, "PORT"],
  ])("does not start with %o", (env, missing) => {
    expect(() => readConfig(env)).toThrow(missing);
  });
});
