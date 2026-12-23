import { describe, expect, it } from "vitest";
import { readConfig, start } from "../src/index.ts";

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

  it.each([
    [{ ROLE: "worker" }, "DATABASE_URL"],
    [{ DATABASE_URL: "postgres://localhost/demo" }, "SERVER_SECRET"],
    [{ PORT: "seventy" }, "PORT"],
  ])("does not start with %o", (env, missing) => {
    expect(() => readConfig(env)).toThrow(missing);
  });
});
