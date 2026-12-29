/** `npm run phone -- talk`: the trial through the microphone, with stand-ins for Retell and for the address. */
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { byHost } from "@ai-agents/connectors/testing";
import type { RawRequest } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { FakeRetell, playCallOfRetell, type ScriptLine } from "@ai-agents/voice/testing";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { run } from "../src/phone/cli/run.ts";
import { openTunnel, type OpenTunnel } from "../src/phone/cli/tunnel.ts";
import { book, messageOf } from "./phone-scripts.ts";

vi.setConfig({ testTimeout: 60_000 });

const ADDRESS = "https://some-words.trycloudflare.com";
const READY = "Listo. Habla con él";

interface TrialOptions {
  /** What they paste when they are asked for the key. */
  pasted?: string[];
  tunnel?: OpenTunnel;
  folder?: string;
  retell?: FakeRetell;
}

async function trial({ pasted, tunnel, folder: given, retell = new FakeRetell() }: TrialOptions = {}, ...args: string[]) {
  const folder = given ?? (await mkdtemp(join(tmpdir(), "talk-")));
  if (given === undefined) onTestFinished(() => rm(folder, { recursive: true, force: true }));
  const clock = new ManualClock("2026-07-20T17:00:00.000Z");
  const printed: string[] = [];
  const closed: string[] = [];
  const keys = [...(pasted ?? [retell.apiKey])];
  let port = 0;
  const here = (path: string, init?: RequestInit): Promise<Response> => fetch(`http://127.0.0.1:${port}${path}`, init);
  const opening: OpenTunnel = async (local) => {
    port = local;
    return { url: ADDRESS, close: () => void closed.push("tunnel") };
  };
  let finish = (): void => undefined;
  const until = new Promise<undefined>((resolve) => {
    finish = () => resolve(undefined);
  });
  const running = run(["talk", ...args, "--es", "--folder", folder], {
    print: (line = "") => void printed.push(line),
    env: {},
    now: () => clock.now(),
    fetch: byHost({ "api.retellai.com": retell.fetch, "some-words.trycloudflare.com": (url: string, init?: RequestInit) => here(new URL(url).pathname, init) }) as typeof fetch,
    ask: () => until,
    askSecret: async () => keys.shift(),
    openTunnel: tunnel ?? opening,
    wait: async () => undefined,
  });
  const text = (): string => printed.join("\n");
  const deliver = async ({ headers, body }: RawRequest): Promise<unknown> => {
    const response = await here("/v1/voice/retell/trial", { method: "POST", headers: headers, body: Buffer.from(body) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  };
  /** From the browser of the console of Retell: without numbers. */
  const call = async (callId: string, lines: ScriptLine[]): Promise<void> => {
    const calls = text().split("Lo que habría llegado").length;
    for await (const _ of playCallOfRetell({ retell, clock, deliver }, { callId, from: "", to: "", greeting: "Hola, soy el asistente de IA.", lines }));
    await vi.waitFor(() => expect(text().split("Lo que habría llegado")).toHaveLength(calls + 1), { timeout: 20_000 });
  };
  return { folder, retell, clock, text, closed, here, deliver, call, running, finish: async () => (finish(), running), until: (words: string) => vi.waitFor(() => expect(text()).toContain(words), { timeout: 20_000 }) };
}

describe("talk", () => {
  it("goes from nothing to a whole call, and shows what would arrive days later", async () => {
    const world = await trial();
    await world.until(READY);
    // The key is kept in its place, and never shown.
    expect(readFileSync(join(world.folder, "trial/.env"), "utf8")).toContain(`RETELL_API_KEY=${world.retell.apiKey}\n`);
    expect(world.text()).not.toContain(world.retell.apiKey);
    const { agentId } = JSON.parse(readFileSync(join(world.folder, "trial/trial.json"), "utf8")) as { agentId: string };
    expect(world.retell.agent(agentId)?.agent).toMatchObject({ agent_name: "Limpieza Arce, prueba", voice_id: "fake-Lucia", webhook_url: `${ADDRESS}/v1/voice/retell/trial`, is_published: true });
    // Nothing of what answers a real phone.
    expect(existsSync(join(world.folder, "trial/platform.json"))).toBe(false);

    await world.call("web_1", book());
    expect(world.text()).toContain("  Cliente    Hola, necesito una limpieza profunda el viernes a las dos de la tarde.");
    for (const written of ["  (book_visit)", "Telegram, 100000002, lunes 20 de julio", "Nueva visita", "Laura Gómez, (604) 555-0142", "Mensaje de texto, +16045550142, jueves 23 de julio a las 2:00 p. m.", "Te recordamos tu visita"]) expect(world.text(), written).toContain(written);

    // Another one, after the days of the first one passed.
    world.clock.advance(60_000);
    await world.call("web_2", messageOf("quiero saber el precio de una mudanza"));
    expect(world.text()).toContain('Dejó un recado: "quiero saber el precio de una mudanza".');
    // Retell says it again.
    expect(await world.deliver(world.retell.webhook({ type: "call_ended", callId: "web_2", at: world.clock.now().toISOString(), endedBy: "caller", transcript: [], durationSeconds: 1 }, world.clock.now()))).toEqual({});

    expect(await world.finish()).toBe(0);
    expect(world.closed).toEqual(["tunnel"]);
    await expect(world.here("/health")).rejects.toThrow("fetch failed");
  });

  it("changes the same assistant the next time, with the new address, and does not ask for the key again", async () => {
    const first = await trial();
    await first.until(READY);
    await first.finish();
    const again = await trial({ folder: first.folder, retell: first.retell, pasted: [] });
    await again.until(READY);
    expect(await again.finish()).toBe(0);
    expect(first.retell.requests.filter(({ path }) => path === "/create-agent")).toHaveLength(1);
    expect(first.retell.requests.some(({ method, path }) => method === "PATCH" && path.startsWith("/update-agent/"))).toBe(true);
  });

  it("asks again when the key is not good, and stops when there is none", async () => {
    const world = await trial({ pasted: ["key_of_somebody_else", new FakeRetell().apiKey] });
    await world.until(READY);
    expect(world.text()).toContain("Retell no acepta esa llave.");
    await world.finish();

    const none = await trial({ pasted: [""] });
    expect(await none.running).toBe(1);
    expect(none.retell.requests).toEqual([]);

    // One that was kept and was changed in the console.
    await writeFile(join(world.folder, "trial/.env"), "RETELL_API_KEY=old_one");
    const changed = await trial({ folder: world.folder });
    await changed.until(READY);
    expect(changed.text()).toContain("ya no funciona");
    await changed.finish();
  });

  it("answers only to Retell", async () => {
    const world = await trial();
    await world.until(READY);
    const body = JSON.stringify({ event: "call_started", call: { call_id: "x" } });
    const statuses = await Promise.all([
      world.here("/v1/voice/retell/trial", { method: "POST", body }),
      world.here("/v1/voice/retell/trial", { method: "POST", body, headers: { "x-retell-signature": "v=1,d=00" } }),
      world.here("/v1/voice/retell/another", { method: "POST", body }),
      world.here("/v1/voice/retell/trial"),
      world.here("/v1/voice/retell/trial", { method: "POST", body: "x".repeat(4_000_001) }),
    ]);
    expect(statuses.map(({ status }) => status)).toEqual([401, 401, 404, 404, 413]);
    // Signed, and not a call.
    const { headers, body: signed } = world.retell.signed({ hello: "there" }, world.clock.now());
    expect((await world.here("/v1/voice/retell/trial", { method: "POST", headers: headers, body: Buffer.from(signed) })).status).toBe(400);
    expect(world.text()).not.toContain("Una llamada");
    // What a stranger sends is not told; a signature of Retell with another key is, once.
    expect(world.text().split("Retell firmó con otra llave")).toHaveLength(2);
    await world.finish();
  });

  it("says what to install when the address cannot be opened, and that another one is needed when it does not arrive", async () => {
    const without = await trial({ tunnel: async () => undefined });
    expect(await without.running).toBe(1);
    expect(without.text()).toContain("winget install --id Cloudflare.cloudflared");

    const lost = await trial({ tunnel: async () => ({ url: "https://nowhere.trycloudflare.com", close: () => undefined }) });
    expect(await lost.running).toBe(1);
    expect(lost.text()).toContain("https://nowhere.trycloudflare.com no llega a esta computadora.");
    expect(lost.retell.requests.some(({ path }) => path === "/create-agent")).toBe(false);
  });

  it("says in the words of Retell what it did not like, and what to look at without a connection", async () => {
    const retell = new FakeRetell();
    // The voices, and then the first thing that it creates.
    retell.failNext(0, 422);
    const world = await trial({ retell });
    expect(await world.running).toBe(1);
    expect(world.text()).toMatch(/Retell answered 422 to create-retell-llm: fault$/);

    const far = new FakeRetell();
    Object.defineProperty(far, "fetch", { value: () => Promise.reject(new TypeError("fetch failed")) });
    const alone = await trial({ retell: far });
    expect(await alone.running).toBe(1);
    expect(alone.text()).toContain("No hay conexión con Retell.");
  });

  it("does not make a business that nobody has, except the one of the trial", async () => {
    const world = await trial({}, "arce");
    expect(await world.running).toBe(1);
    expect(existsSync(join(world.folder, "arce"))).toBe(false);
  });
});

describe("the address of this computer", () => {
  const program = (code: string, timeoutMs = 10_000, waits: { connectMs?: number; settleMs?: number } = { connectMs: 100, settleMs: 0 }) => openTunnel({ command: process.execPath, argsFor: (port) => ["-e", code, String(port)], timeoutMs, ...waits });
  const SAYS_ADDRESS = `console.error("INF |  https://some-words.trycloudflare.com   |");`;
  const stays = "setInterval(() => {}, 1000);";

  it("is the one that the program says, also in the middle of its log", async () => {
    const tunnel = await program(`console.error("INF Requesting new quick Tunnel on trycloudflare.com... https://api.trycloudflare.com/tunnel"); setTimeout(() => console.error("INF |  https://port-" + process.argv.at(-1) + ".trycloudflare.com   |"), 50); setInterval(() => {}, 1000);`)(3055);
    expect(tunnel?.url).toBe("https://port-3055.trycloudflare.com");
    tunnel?.close();
  });

  it("is given once the program says that it is connected, and not before", async () => {
    const started = performance.now();
    const tunnel = await program(`${SAYS_ADDRESS} setTimeout(() => console.error("INF Registered tunnel connection connIndex=0"), 600); ${stays}`, 10_000, { connectMs: 8000, settleMs: 200 })(1);
    const took = performance.now() - started;
    expect([took >= 750, took < 6000]).toEqual([true, true]);
    tunnel?.close();
  });

  it("is given anyway when the program never says that it is connected", async () => {
    const tunnel = await program(`${SAYS_ADDRESS} ${stays}`)(1);
    expect(tunnel?.url).toBe("https://some-words.trycloudflare.com");
    tunnel?.close();
  });

  it("is none when the program ends before connecting", async () => {
    await expect(program(`${SAYS_ADDRESS} setTimeout(() => process.exit(1), 100);`, 10_000, { connectMs: 8000 })(1)).rejects.toThrow("it ended with 1");
  });

  it("is none when the program is not there", async () => {
    expect(await openTunnel({ command: "a-program-that-nobody-has" })(1)).toBeUndefined();
  });

  it("says why there is none, with the last thing that the program said", async () => {
    await expect(program(`console.error("ERR no network"); process.exit(1);`)(1)).rejects.toThrow(/it ended with 1\nERR no network/);
    await expect(program("setInterval(() => {}, 1000);", 300)(1)).rejects.toThrow("it took more than 0.3 seconds");
  });
});
