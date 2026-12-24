import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createWorld, SITE } from "./world.ts";

/** Attacks that the other tests did not try: on the shape of what arrives, not on what it says. */
describe("a request made to break the server", () => {
  const raw = (body: string | Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}): RequestInit => ({ method: "POST", headers: { "content-type": "application/json", origin: SITE, ...headers }, body });

  it("is refused without an error of ours, whatever it brings, and the next customer is served", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    const auth = { authorization: `Bearer ${visitor.token}` };
    const nested = `${'{"id":'.repeat(20_000)}1${"}".repeat(20_000)}`;
    const attempts: [string, RequestInit][] = [
      ["/v1/widget/messages", raw(nested, auth)],
      ["/v1/widget/messages", raw("[".repeat(50_000), auth)],
      ["/v1/widget/messages", raw('{"id":"m1","text":{"$gt":""}}', auth)],
      ["/v1/widget/messages", raw('{"id":["m1"],"text":"hi"}', auth)],
      ["/v1/widget/messages", raw('{"id":"m1","text":"a\\u0000b\\ud800"}', auth)],
      ["/v1/widget/messages", raw(new Uint8Array([0xff, 0xfe, 0x00, 0x7b]), auth)],
      ["/v1/widget/messages", raw(new Uint8Array(gzipSync("0".repeat(5_000_000))), { ...auth, "content-encoding": "gzip" })],
      ["/v1/widget/session", raw('{"key":{"__proto__":{"admin":true}}}')],
      ["/v1/widget/session", raw(`{"key":"${"a.".repeat(500)}"}`)],
      ["/v1/widget/session", raw('{"key":"../../bright-home.x"}')],
      ["/v1/panel/login", raw('{"business":"bright-home\' OR 1=1 --","email":"a@b.test","password":"x"}')],
      ["/v1/panel/login", raw('{"business":["bright-home"],"email":{"like":"%"},"password":true}')],
      ["/v1/webhooks/telegram/%00", raw("{}")],
      ["/v1/webhooks/whatsapp/bright-home.%2e%2e%2f", raw("{}")],
    ];
    for (const [path, init] of attempts) {
      const response = await world.request(path, init);
      const text = await response.text();
      expect(response.status, `${path} ${text.slice(0, 200)}`).toBeLessThan(500);
      expect(text).not.toMatch(/node_modules|SQLSTATE|syntax error at|at \S+:\d+:\d+/);
    }
    expect(({} as { admin?: boolean }).admin).toBeUndefined();

    expect((await visitor.say("good-1", "How much is an oven cleaning?")).status).toBeLessThan(300);
    await world.run();
    expect((await visitor.conversation()).messages.at(-1)?.author).toBe("agent");
  });

  it("cannot change who is asking with a name of somebody else in the body or the address", async () => {
    const world = await createWorld();
    const staff = await world.staff();
    const mine = await staff.get("/v1/panel/conversations");
    for (const query of ["?tenantId=juniper-dental", "?tenant=juniper-dental&business=juniper-dental"]) {
      const asked = await staff.get(`/v1/panel/conversations${query}`);
      expect([mine.status, asked.status === 200 || asked.status === 400]).toEqual([200, true]);
      if (asked.status === 200) expect(await asked.json()).toEqual(await (await staff.get("/v1/panel/conversations")).json());
    }
  });

  it("gets nothing outside of the panel by its address", async () => {
    const world = await createWorld();
    for (const path of ["/panel/..%2f..%2fpackage.json", "/panel/%2e%2e/%2e%2e/.env", "/panel/../../etc/passwd", "/panel//etc/passwd", "/panel/assets/%2e%2e/%2e%2e/package.json"]) {
      const text = await (await world.request(path)).text();
      expect(text).not.toMatch(/"workspaces"|root:|DATABASE/);
    }
  });
});

it("a token of a visitor that was changed, cut or signed for nothing opens no door", async () => {
  const world = await createWorld();
  const { token } = await world.visitor();
  const parts = token.split(".");
  const forged = [token.slice(0, -1), `${token}x`, parts.slice(0, -1).join("."), `${parts.slice(0, -1).join(".")}.`, token.toUpperCase(), "null", "undefined", "."];
  for (const one of forged) {
    const response = await world.request("/v1/widget/conversation", { headers: { authorization: `Bearer ${one}`, origin: SITE } });
    expect(response.status, one).toBe(401);
  }
});
