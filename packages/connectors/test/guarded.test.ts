import { AppError } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, onTestFinished } from "vitest";
import { guardedFetch, type Address, type GuardOptions, type Transport } from "../src/http/guarded.ts";
import { sendWebhook } from "../src/webhook.ts";

const NAMES: Record<string, string[]> = {
  "hooks.bright-home.test": ["93.184.216.34"],
  "other.bright-home.test": ["93.184.216.35"],
  "inside.bright-home.test": ["10.0.0.8"],
  "metadata.bright-home.test": ["169.254.169.254"],
  // One public address beside a private one.
  "mixed.bright-home.test": ["93.184.216.34", "127.0.0.1"],
};
const resolve = async (host: string): Promise<Address[]> => (NAMES[host] ?? []).map((address) => ({ address, family: 4 }));

/** A network where each address answers with what `route` says; it records what was reached. */
function network(route: (url: URL) => { status: number; location?: string } = () => ({ status: 200 }), options: GuardOptions = {}) {
  const reached: string[] = [];
  const transport: Transport = async (url, _, { address }) => {
    reached.push(`${url.host} at ${address}`);
    const { status, location } = route(url);
    return new Response("{}", { status, headers: location === undefined ? {} : { location } });
  };
  const fetch = guardedFetch({ resolve, transport, ...options });
  const send = (url: string) => fetch(url, { method: "POST", headers: {}, body: "{}", signal: new AbortController().signal });
  return { fetch, send, reached };
}

const INSIDE = [
  "https://localhost/hook",
  "https://localhost./hook",
  "https://api.localhost/hook",
  "https://printer.local/hook",
  "https://metadata.google.internal/computeMetadata",
  "https://127.0.0.1/hook",
  "https://127.1/hook",
  "https://2130706433/hook",
  "https://0x7f000001/hook",
  "https://0.0.0.0/hook",
  "https://10.1.2.3/hook",
  "https://172.16.9.9/hook",
  "https://192.168.1.1/hook",
  "https://100.64.0.1/hook",
  "https://169.254.169.254/latest/meta-data",
  "https://[::1]/hook",
  "https://[::]/hook",
  "https://[::ffff:169.254.169.254]/hook",
  "https://[fe80::1]/hook",
  "https://[fd00::1]/hook",
  "https://[2002:7f00:1::]/hook",
  "https://inside.bright-home.test/hook",
  "https://metadata.bright-home.test/hook",
  "https://mixed.bright-home.test/hook",
];

describe("an address that a business typed", () => {
  it.each(INSIDE)("never reaches the inside of the network: %s", async (url) => {
    const { send, reached } = network();
    await expect(send(url)).rejects.toMatchObject({ code: "forbidden" });
    expect(reached).toEqual([]);
  });

  it.each(INSIDE)("nor by a redirect to %s", async (url) => {
    const { send, reached } = network(() => ({ status: 307, location: url }));
    await expect(send("https://hooks.bright-home.test/hook")).rejects.toMatchObject({ code: "forbidden" });
    expect(reached).toEqual(["hooks.bright-home.test at 93.184.216.34"]);
  });

  it.each(["http://hooks.bright-home.test/hook", "https://user:password@hooks.bright-home.test/hook", "ftp://hooks.bright-home.test/hook"])("is refused as %s", async (url) => {
    await expect(network().send(url)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("goes to the address that was checked, also after a redirect that keeps the delivery", async () => {
    const { send, reached } = network((url) => (url.pathname === "/old" ? { status: 308, location: "https://other.bright-home.test/new" } : { status: 200 }));
    expect((await send("https://hooks.bright-home.test/old")).status).toBe(200);
    expect(reached).toEqual(["hooks.bright-home.test at 93.184.216.34", "other.bright-home.test at 93.184.216.35"]);
  });

  it("does not follow a redirect that would turn the delivery into a read, nor go round for ever", async () => {
    await expect(network(() => ({ status: 302, location: "/elsewhere" })).send("https://hooks.bright-home.test/a")).rejects.toMatchObject({ code: "invalid_input" });
    const circle = network(() => ({ status: 307, location: "/a" }));
    await expect(circle.send("https://hooks.bright-home.test/a")).rejects.toMatchObject({ code: "invalid_input" });
    expect(circle.reached).toHaveLength(4);
  });

  it("is what a webhook is sent through when nothing else is said", async () => {
    const clock = new ManualClock("2026-03-16T10:00:00.000Z");
    for (const url of ["https://localhost/hook", "https://169.254.169.254/latest"]) {
      await expect(sendWebhook({ url, secret: "an-invented-secret" }, {}, "one", { clock })).rejects.toBeInstanceOf(AppError);
    }
  });
});

describe("the real connection", () => {
  it("goes to the resolved address and not to what the name says by then, for an origin that the operator trusts", async () => {
    const server = createServer((request, response) => {
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ host: request.headers.host, method: request.method }));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    onTestFinished(() => new Promise<void>((done) => server.close(() => done())));
    const { port } = server.address() as AddressInfo;
    const origin = `http://bridge.bright-home.test:${port}`;
    const fetch = guardedFetch({ trusted: [origin], resolve: async () => [{ address: "127.0.0.1", family: 4 }] });
    const answer = await fetch(`${origin}/hook`, { method: "POST", headers: {}, body: "{}", signal: new AbortController().signal });
    expect(JSON.parse(await answer.text())).toEqual({ host: `bridge.bright-home.test:${port}`, method: "POST" });
  });
});
