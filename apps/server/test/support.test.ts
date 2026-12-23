/** The support agent on the real server: what its unit tests do with counters in memory, here with the database. */
import { gunzipSync } from "node:zlib";
import { createSupportTools } from "@ai-agents/support";
import { brightHomeOrders, MemoryCrm } from "@ai-agents/support/bright-home";
import { describe, expect, it } from "vitest";
import { brightHome } from "../src/index.ts";
import { createWorld } from "./world.ts";

function openSupport() {
  const crm = new MemoryCrm();
  const business = { ...brightHome, tools: ({ clock, countAttempt }: Parameters<typeof brightHome.tools>[0]) => createSupportTools({ orders: brightHomeOrders(clock), crm, countAttempt, timeZone: "America/Chicago" }) };
  return { crm, world: createWorld({}, business) };
}

describe("the support agent on the server", () => {
  it("answers with a source that the widget can show", async () => {
    const world = await openSupport().world;
    const visitor = await world.visitor();
    await visitor.say("m1", "How much is a deep cleaning for a 2 bedroom apartment?");
    await world.run();
    expect((await visitor.conversation()).messages.at(-1)).toMatchObject({
      author: "agent",
      text: expect.stringContaining("$210") as string,
      citations: [expect.objectContaining({ title: "Services and prices 2026", quote: expect.stringContaining("$210") as string })],
    });
  });

  it("stops the guesses of somebody who opens a new visit for each one, and stores no phone to count them", async () => {
    const world = await openSupport().world;
    const answers: string[] = [];
    for (let guess = 0; guess < 11; guess++) {
      const visitor = await world.visitor();
      // The last one is right, and too late.
      await visitor.say("m1", `Where is JOB-1043? My phone is 512-555-01${guess === 10 ? "77" : String(guess + 10)}`);
      await world.run();
      answers.push((await visitor.conversation()).messages.at(-1)?.text ?? "");
    }
    expect(answers.slice(0, 10).every((text) => text.includes("do not match any visit"))).toBe(true);
    expect(answers[10]).toContain("can't keep checking");
    const { rows } = await world.db.transaction((sql) => sql.query<{ key: string }>("select key from rate_counters"));
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.filter(({ key }) => !/^[0-9a-f]{64}$/.test(key))).toEqual([]);
  });

  it("sends the request once when the yes arrives twice", async () => {
    const { crm, world: opening } = openSupport();
    const world = await opening;
    const visitor = await world.visitor();
    await visitor.say("m1", "I want a quote for a deep cleaning on Friday");
    await world.run();
    await visitor.say("m2", "I'm Laura Gómez, 512-555-0142");
    await world.run();
    expect(crm.leads).toEqual([]);
    await Promise.all([visitor.say("m3", "yes"), visitor.say("m3", "yes")]);
    await visitor.say("m4", "yes");
    await world.run();
    await world.run();
    expect(crm.leads).toEqual([expect.objectContaining({ firstName: "Laura", phone: "512-555-0142" })]);
  });
});

describe("GET /widget.js", () => {
  it("gives the widget to any site, compressed, and not again when it did not change", async () => {
    const world = await createWorld();
    const response = await world.request("/widget.js", { headers: { "accept-encoding": "br, gzip" } });
    expect([response.status, response.headers.get("content-type"), response.headers.get("cache-control")]).toEqual([200, "text/javascript; charset=utf-8", "public, max-age=600"]);
    expect(gunzipSync(new Uint8Array(await response.arrayBuffer())).toString()).toContain("widget");
    const again = await world.request("/widget.js", { headers: { "if-none-match": response.headers.get("etag") ?? "" } });
    expect(again.status).toBe(304);
    expect(await (await world.request("/widget.js")).text()).toContain("widget");
  });

  it("the rest is never kept by a browser", async () => {
    const world = await createWorld();
    expect((await world.request("/health")).headers.get("cache-control")).toBe("no-store");
  });
});
