/** `npm run phone`, with a stand-in for each account. */
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeResend, FakeTelegram, FakeTwilio } from "@ai-agents/channels/testing";
import { byHost, fakeGoogleCalendar, fakeServiceAccount, fakeSheets } from "@ai-agents/connectors/testing";
import type { ModelEvent, ModelProvider, ModelRequest } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { FakeRetell } from "@ai-agents/voice/testing";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { WrittenBusiness } from "../src/phone/business-file.ts";
import { leftFromExample } from "../src/phone/cli/check.ts";
import type { Context } from "../src/phone/cli/context.ts";
import { run } from "../src/phone/cli/run.ts";
import { converse, showWritten } from "../src/phone/cli/try.ts";
import { inspectBusiness } from "../src/phone/folder.ts";
import { openRehearsal } from "../src/phone/rehearsal.ts";
import { example } from "./phone-world.ts";

vi.setConfig({ testTimeout: 60_000 });

const NOW = "2026-07-20T17:00:00.000Z";
const NUMBER = "+16045550250";
const CHAT = "987654321";
const SHEET = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const CALENDAR = "visits@group.calendar.google.com";
const answer = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });

/** Of a business that is real in everything but its accounts. */
const own = (id: string): WrittenBusiness => {
  const text = JSON.stringify(example(id))
    .replaceAll(/\+160455501(\d{2})/g, "+160455502$1")
    .replaceAll("100000002", CHAT)
    .replaceAll("limpieza-arce.test", "limpieza-arce.example")
    .replaceAll("limpieza-arce@group.calendar.test", CALENDAR)
    .replaceAll("1demo-sheet-of-limpieza-arce-00000", SHEET)
    .replaceAll("REPLACE_WITH_VOICE_ID", "fake-Lucia");
  return JSON.parse(text) as WrittenBusiness;
};

async function commands({ business = own("limpieza-arce"), keys = {}, env = {} }: { business?: WrittenBusiness | null; keys?: Record<string, string>; env?: Record<string, string> } = {}) {
  const folder = await mkdtemp(join(tmpdir(), "phone-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  const clock = new ManualClock(NOW);
  const [telegram, resend, twilio] = [new FakeTelegram(), new FakeResend(), new FakeTwilio()];
  const retell = new FakeRetell({ numbers: [NUMBER] });
  const robot = fakeServiceAccount(clock, "calls@demo-project.iam.gserviceaccount.com");
  const google = fakeGoogleCalendar({ [CALENDAR]: "robot-1" });
  const sheets = fakeSheets(SHEET, "robot-1");
  sheets.grid("Llamadas");
  const state = { chats: [CHAT], domains: "verified", isHealthy: true, texts: "https://calls.example.com/v1/texts/arce" };
  const telegramApi = async (url: string, init: { body?: string }): Promise<Response> => {
    const { pathname, searchParams } = new URL(url);
    if (!pathname.startsWith(`/bot${telegram.botToken}/`)) return answer(401, { ok: false });
    const method = pathname.split("/").at(-1);
    if (method === "getMe") return answer(200, { ok: true, result: { username: "arce_calls_bot" } });
    if (method === "getChat") return state.chats.includes(searchParams.get("chat_id") ?? "") ? answer(200, { ok: true, result: { first_name: "Marta" } }) : answer(400, { ok: false });
    if (method === "getUpdates") return answer(200, { ok: true, result: [{ update_id: 1, message: { chat: { id: 987654321, first_name: "Marta" } } }, { update_id: 2, my_chat_member: { chat: { id: -100200300, title: "Equipo Arce" } } }] });
    return telegram.fetch(url, init);
  };
  const outside = byHost({
    "api.retellai.com": retell.fetch,
    "api.telegram.org": telegramApi,
    "api.resend.com": async (url, init) => (url.endsWith("/domains") ? (state.domains === "restricted" ? answer(401, { name: "restricted_api_key" }) : answer(200, { data: [{ name: "limpieza-arce.example", status: state.domains }] })) : resend.fetch(url, init)),
    "api.twilio.com": async (url, init) => (url.includes("IncomingPhoneNumbers") ? answer(200, { incoming_phone_numbers: [{ phone_number: "+16045550251", sms_url: state.texts, capabilities: { sms: true } }] }) : twilio.fetch(url, init)),
    "oauth2.googleapis.com": robot.fetch,
    "www.googleapis.com": google.fetch,
    "sheets.googleapis.com": sheets.fetch,
    "calls.example.com": async () => answer(state.isHealthy ? 200 : 502, {}),
  });
  for (let index = 2; index < 20; index++) {
    sheets.tokens.add(`robot-${index}`);
    google.tokens.get(CALENDAR)?.add(`robot-${index}`);
  }
  const all = { RETELL_API_KEY: retell.apiKey, TELEGRAM_BOT_TOKEN: telegram.botToken, RESEND_API_KEY: resend.apiKey, TWILIO_ACCOUNT_SID: twilio.accountSid, TWILIO_AUTH_TOKEN: twilio.authToken, ...keys };
  await writeFile(join(folder, ".env"), Object.entries(all).map(([name, value]) => `${name}=${value}`).join("\n"));
  await writeFile(join(folder, "google.json"), robot.file);
  const printed: string[] = [];
  const base = { print: (line = "") => void printed.push(line), env: { PUBLIC_URL: "https://calls.example.com", LANG: "es_CA.UTF-8", ...env }, now: () => clock.now(), fetch: outside as typeof fetch };
  const phone = async (...args: string[]): Promise<{ code: number; text: string }> => {
    printed.length = 0;
    const code = await run([...args, "--folder", folder], base);
    return { code, text: printed.join("\n") };
  };
  const write = (id: string, file: WrittenBusiness): Promise<void> => writeFile(join(folder, id, "business.json"), JSON.stringify(file));
  if (business !== null) {
    await phone("new", "arce", "--like", "limpieza-arce");
    await write("arce", business);
  }
  return { folder, phone, write, clock, retell, telegram, resend, google, sheets, robot, state, base };
}

describe("new", () => {
  it("makes a folder that only its owner reads, with its keys to fill in, and never writes over another", async () => {
    const { folder, phone } = await commands({ business: null });
    expect(await phone("new", "arce")).toMatchObject({ code: 0, text: expect.stringContaining("npm run phone -- check arce") as string });
    expect(readFileSync(join(folder, "arce/.env"), "utf8").split("\n").filter((line) => /^[A-Z_]+=/.test(line))).toEqual(["RETELL_API_KEY=", "TELEGRAM_BOT_TOKEN="]);
    await writeFile(join(folder, "arce/.env"), "RETELL_API_KEY=mine");
    expect(await phone("new", "arce")).toMatchObject({ code: 1, text: expect.stringContaining("Ya existe") as string });
    expect(readFileSync(join(folder, "arce/.env"), "utf8")).toBe("RETELL_API_KEY=mine");
    for (const id of ["../arce", "Arce", "a"]) expect((await phone("new", id)).code, id).toBe(2);
    expect((await phone("new", "otro", "--like", "nada")).text).toContain("limpieza-arce, pinturas-olmo, techos-cumbre");
  });

  it("says what is still of the example, wherever it is", () => {
    expect(leftFromExample(example("limpieza-arce"))).toEqual([
      "line.number",
      "line.voiceId",
      "team.phone",
      "team.onDuty.phone",
      "notices.telegram.chatId",
      "notices.email.to[1]",
      "notices.email.from",
      "limit.whenReached.callsGoTo",
      "visits.calendar.google",
      "texts.by.sms",
      "sheet.id",
    ]);
    expect(leftFromExample(own("limpieza-arce"))).toEqual([]);
  });
});

describe("check", () => {
  it("finds everything right, and says what cannot be known without sending", async () => {
    const { phone, retell, telegram, resend, sheets } = await commands();
    const { code, text } = await phone("check", "arce");
    expect(text).not.toContain("[falta]");
    expect(code).toBe(0);
    for (const line of ["Retell: La llave funciona. La voz es Lucia.", "Número: Está en la cuenta, y todavía no tiene asistente.", "Telegram: @arce_calls_bot puede escribirle a Marta.", "Correo: La llave funciona, y limpieza-arce.example está verificado.", 'horas libres para "Limpieza estándar" en dos semanas', 'Hoja: Se puede leer, y tiene la pestaña "Llamadas"', "A2P 10DLC", "Servidor: https://calls.example.com contesta."]) expect(text).toContain(line);
    // It only looks.
    expect(retell.requests.map(({ method }) => method)).toEqual(["GET", "GET"]);
    expect([telegram.sent, resend.sent, sheets.grid("Llamadas")]).toEqual([[], [], []]);
  });

  it("says what is wrong with each account, and goes on with the others", async () => {
    const business = own("limpieza-arce");
    const { phone, state, google, sheets, robot } = await commands({ business: { ...business, line: { ...business.line, number: "+16045550299", voiceId: "nobody" } } });
    Object.assign(state, { chats: [], domains: "pending", isHealthy: false, texts: "" });
    google.tokens.get(CALENDAR)?.clear();
    sheets.tokens.clear();
    const { code, text } = await phone("check", "arce");
    expect(code).toBe(1);
    for (const line of ["line.voiceId no es una de sus voces", "+16045550299 no está en esa cuenta de Retell", "no puede escribir en ese chat", "limpieza-arce.example no está verificado", `Comparte el calendario con ${robot.email}`, `Comparte la hoja con ${robot.email} como editor`, "contesta con un error (HTTP 502)", "A message comes in"]) expect(text).toContain(line);
  });

  it("explains where a missing key is, and shows no key", async () => {
    const { phone, retell } = await commands({ keys: { TELEGRAM_BOT_TOKEN: "" } });
    const { code, text } = await phone("check", "arce");
    expect([code, text.includes("Falta TELEGRAM_BOT_TOKEN, para notices.telegram. En Telegram, escríbele a @BotFather")]).toEqual([1, true]);
    const wrong = await commands({ keys: { RETELL_API_KEY: "key_wrong_one" } });
    const answered = await wrong.phone("check", "arce", "--en");
    expect(answered.text).toContain("[missing]");
    expect(`${text}${answered.text}`).not.toMatch(new RegExp(`${retell.apiKey}|key_wrong_one|fake-telegram|re_fake`));
  });

  it("says that a file has something wrong, with its name", async () => {
    const { phone, folder } = await commands();
    await writeFile(join(folder, "arce/business.json"), '{ "name": "Arce", }');
    expect((await phone("check", "arce")).text).toContain("No es un JSON válido");
    expect((await phone("check")).text).toContain("Hay: arce.");
    expect((await phone("check", "olmo")).text).toContain("No existe");
  });
});

describe("create", () => {
  const made = (folder: string) => JSON.parse(readFileSync(join(folder, "arce/platform.json"), "utf8")) as { agentId: string };

  it("makes the assistant, publishes it and puts it on the number", async () => {
    const { phone, folder, retell } = await commands();
    const { code, text } = await phone("create", "arce");
    expect(code).toBe(0);
    expect(text).toContain(`${NUMBER} ya lo contesta el asistente.`);
    expect(text).toContain("https://calls.example.com/v1/texts/arce");
    const { agentId } = made(folder);
    const { agent, llm } = retell.agent(agentId) ?? {};
    expect(agent).toMatchObject({ agent_name: "Limpieza Arce", voice_id: "fake-Lucia", language: ["es-419", "en-US"], timezone: "America/Vancouver", max_call_duration_ms: 600_000, data_storage_retention_days: 30, is_published: true, webhook_url: "https://calls.example.com/v1/voice/retell/arce" });
    expect(llm).toMatchObject({ is_published: true, start_speaker: "agent", begin_message: expect.stringContaining("Soy el asistente de IA. Esta llamada se graba.") as string });
    const tools = llm?.general_tools as { name: string; type: string; parameters?: { properties: Record<string, { description?: string }> } }[];
    // Its team reads Spanish: an owner who does not read English gets what an English caller said.
    expect(tools.find(({ name }) => name === "take_message")?.parameters?.properties.about?.description).toContain("in Spanish even if they speak another language");
    expect(tools.map(({ name }) => name)).toEqual(["find_times", "book_visit", "check_visit", "change_visit", "cancel_visit", "take_message", "report_emergency", "end_call", "confirm_action", "request_human", "transfer_to_team", "transfer_to_on_duty", "hang_up"]);
    expect(retell.numbers.get(NUMBER)).toMatchObject({ nickname: "Limpieza Arce", inbound_agents: [{ agent_id: agentId, agent_version: "latest_published", weight: 1 }], inbound_webhook_url: "https://calls.example.com/v1/voice/retell/arce/incoming", fallback_number: "+16045550200" });
    expect((await phone("check", "arce")).text).toContain("Está en la cuenta y tiene un asistente.");
  });

  it("changes the one that it made, through a draft, and makes no other", async () => {
    const { phone, folder, write, retell } = await commands();
    await phone("create", "arce");
    const { agentId } = made(folder);
    await write("arce", { ...own("limpieza-arce"), name: "Arce y Hermanas" });
    retell.requests.length = 0;
    expect(await phone("create", "arce")).toEqual({ code: 0, text: `Asistente cambiado: ${agentId}, versión 1\n${NUMBER} ya lo contesta el asistente.` });
    expect(made(folder).agentId).toBe(agentId);
    expect(retell.agent(agentId)).toMatchObject({ agent: { version: 1, is_published: true, agent_name: "Arce y Hermanas" }, llm: { is_published: true, begin_message: expect.stringContaining("Arce y Hermanas") as string } });
    expect(retell.requests.map(({ method, path }) => `${method} ${path}`)).toEqual([
      `GET /get-agent/${agentId}`,
      `POST /create-agent-version/${agentId}`,
      `GET /get-agent/${agentId}`,
      "PATCH /update-retell-llm/llm_1?version=1",
      `PATCH /update-agent/${agentId}?version=1`,
      `POST /publish-agent-version/${agentId}`,
      `PATCH /update-phone-number/${encodeURIComponent(NUMBER)}`,
    ]);
  });

  it("goes on from where it failed, without making the same thing twice", async () => {
    const { phone, retell, folder } = await commands();
    // The model is made, and the agent is not.
    retell.failNext(0, 500);
    await expect(phone("create", "arce")).rejects.toMatchObject({ code: "unavailable" });
    expect(JSON.parse(readFileSync(join(folder, "arce/platform.json"), "utf8"))).toEqual({ platform: "retell", llmId: "llm_1" });
    expect((await phone("create", "arce")).code).toBe(0);
    expect(retell.requests.filter(({ path }) => path === "/create-retell-llm")).toHaveLength(1);
    expect(made(folder)).toMatchObject({ llmId: "llm_1", agentId: "agent_1" });
    // Somebody deletes it in the console.
    await writeFile(join(folder, "arce/platform.json"), JSON.stringify({ platform: "retell", llmId: "llm_1", agentId: "agent_gone" }));
    expect((await phone("create", "arce")).code).toBe(0);
    expect(made(folder).agentId).toBe("agent_2");
  });

  it("stops when something is missing, and shows everything with --dry-run without any account", async () => {
    const { phone, retell, write } = await commands({ env: { PUBLIC_URL: "http://calls.example.com" }, keys: { RETELL_API_KEY: "" } });
    const stopped = await phone("create", "arce");
    expect([stopped.code, stopped.text]).toEqual([1, "Todavía no se puede:\n  - Falta RETELL_API_KEY\n  - Falta PUBLIC_URL, o --url, con la dirección https de tu servidor"]);
    await write("arce", example("limpieza-arce"));
    const { code, text } = await phone("create", "arce", "--dry-run");
    expect(code).toBe(0);
    expect(text).toContain('"begin_message": "Hola, gracias por llamar a Limpieza Arce.');
    expect(text).toContain("Esto es una prueba.");
    expect(retell.requests).toEqual([]);
  });

  it("writes the file to import when the platform is Vapi", async () => {
    const { phone, folder, write } = await commands();
    const { limit: _, ...rest } = own("limpieza-arce");
    await write("arce", { ...rest, line: { platform: "vapi" } });
    await writeFile(join(folder, "arce/.env"), "VAPI_SECRET=a-long-one");
    expect(await phone("create", "arce")).toMatchObject({ code: 0, text: expect.stringContaining("En Vapi el asistente se crea a mano") as string });
    const file = readFileSync(join(folder, "arce/vapi.json"), "utf8");
    expect(file).toContain("https://calls.example.com/v1/voice/vapi/arce");
    expect(file).not.toContain("a-long-one");
  });
});

describe("the small ones", () => {
  it("list the voices and the chats", async () => {
    const { phone } = await commands({ business: null });
    expect((await phone("voices")).text).toContain("fake-Lucia                   Lucia, female, Mexican, elevenlabs");
    expect((await phone("chats")).text).toContain("987654321        Marta\n-100200300       Equipo Arce");
  });

  it("send a notice to every place, and say which one failed", async () => {
    const { phone, clock, telegram, resend } = await commands();
    expect(await phone("notice", "arce")).toMatchObject({ code: 0 });
    expect(telegram.sent[0]?.text).toContain("Aviso de prueba");
    expect(resend.emails).toMatchObject([{ to: "dueno@limpieza-arce.example", subject: "Aviso de prueba - Limpieza Arce" }]);
    clock.advance(1000);
    telegram.failNext({ status: 403, body: { ok: false } });
    const failed = await phone("notice", "arce");
    expect([failed.code, failed.text.includes(`[falló] telegram:${CHAT}`), resend.emails.length]).toEqual([1, true, 2]);
  });

  it("send a notice with only the keys of the notices, whatever else the business uses", async () => {
    const business = { ...own("limpieza-arce"), notices: { telegram: { chatId: CHAT } } };
    const others = { RETELL_API_KEY: "", TWILIO_ACCOUNT_SID: "", TWILIO_AUTH_TOKEN: "", RESEND_API_KEY: "" };
    const { phone, folder, telegram } = await commands({ business, keys: others });
    await rm(join(folder, "google.json"));
    expect(await phone("notice", "arce")).toMatchObject({ code: 0 });
    expect(telegram.sent).toMatchObject([{ to: CHAT }]);
    const without = await commands({ business, keys: { ...others, TELEGRAM_BOT_TOKEN: "" } });
    const { code, text } = await without.phone("notice", "arce");
    expect([code, text.trim(), without.telegram.sent]).toEqual([1, "Faltan llaves: TELEGRAM_BOT_TOKEN", []]);
  });

  it("say in Spanish what is wrong in the file, and give the next command in Spanish", async () => {
    const { line, ...rest } = own("limpieza-arce");
    const { phone } = await commands({ business: { ...rest, line, timeZone: "Vancouver", team: { ...rest.team, phone: "604 555 0101" } } });
    const { text } = await phone("check", "arce");
    expect(text).toContain('timeZone: no es una zona horaria. Escríbela como "America/Vancouver"');
    expect(text).toContain('team.phone: escríbelo con su país, como "+16045550142"');
  });

  it("warn that nobody of the team ever answers", async () => {
    const business = own("limpieza-arce");
    const { phone } = await commands({ business: { ...business, team: { ...business.team, hours: {} } } });
    expect((await phone("check", "arce")).text).toContain("team.hours está vacío");
  });

  it("say that the use is in the server, and which commands there are", async () => {
    const { phone } = await commands();
    expect((await phone("usage", "arce")).text).toContain("Falta DATABASE_URL");
    expect((await phone()).text).toContain("npm run phone -- <comando> [negocio]");
    expect(await phone("nothing")).toMatchObject({ code: 2 });
    expect((await phone("try", "arce")).text).toContain("hace falta la llave de una IA");
  });
});

/** Says what each step says, and asks for the tools that it names. */
class Scripted implements ModelProvider {
  readonly name = "mock";
  readonly requests: ModelRequest[] = [];
  readonly #steps: (string | { tool: string; input: (request: ModelRequest) => unknown })[];
  constructor(steps: (string | { tool: string; input: (request: ModelRequest) => unknown })[]) {
    this.#steps = steps;
  }
  async *stream(request: ModelRequest): AsyncIterable<ModelEvent> {
    this.requests.push(structuredClone(request));
    const step = this.#steps.shift() ?? "…";
    if (typeof step === "string") yield { type: "text", delta: step };
    else yield { type: "tool_call", call: { id: `call-${this.requests.length}`, name: step.tool, input: step.input(request) } };
    yield { type: "done", reason: "end", usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 }, model: "mock-1" };
  }
}

describe("try", () => {
  it("is a call with the same instructions and tools as the real one, and shows what would arrive days later", async () => {
    const { folder, base } = await commands();
    const inspected = await inspectBusiness(folder, "arce");
    if ("problems" in inspected) throw new Error(inspected.problems.join());
    const rehearsal = await openRehearsal(inspected.business, { now: NOW, repeatable: true });
    onTestFinished(() => rehearsal.close());
    const lastResult = ({ messages }: ModelRequest): { data: { result: { options: { startsAt: string }[] } } } => {
      const last = messages.findLast(({ role }) => role === "tool");
      return JSON.parse(last?.role === "tool" ? (last.results[0]?.content ?? "{}") : "{}") as { data: { result: { options: { startsAt: string }[] } } };
    };
    let startsAt = "";
    const model = new Scripted([
      { tool: "find_times", input: () => ({ service: "Limpieza profunda", when: "el viernes a las dos de la tarde" }) },
      "Sí, está libre. ¿A nombre de quién, qué teléfono y qué dirección? ¿Te mandamos un recordatorio?",
      {
        tool: "book_visit",
        input: () => ({ service: "Limpieza profunda", startsAt, name: "Laura Gómez", phone: "604 555 0242", address: "15 Alder Street", mayText: true }),
      },
      // It reads the question that the tool gave it.
      "",
      { tool: "confirm_action", input: () => ({}) },
      { tool: "end_call", input: () => ({ reason: "finished" }) },
      { tool: "hang_up", input: () => ({}) },
    ]);
    const reading = model.stream.bind(model);
    model.stream = async function* (request) {
      if (startsAt === "" && request.messages.some(({ role }) => role === "tool")) startsAt = lastResult(request).data.result.options[0]?.startsAt ?? "";
      for await (const event of reading(request)) {
        const asked = request.messages.at(-1);
        // Said as the platform says it: word by word.
        if (event.type === "text" && event.delta === "" && asked?.role === "tool") yield { type: "text", delta: (JSON.parse(asked.results[0]?.content ?? "{}") as { result: string }).result };
        else yield event;
      }
    };
    const lines = ["Hola, quiero una limpieza profunda el viernes a las dos.", "Laura Gómez, 604 555 0242, 15 Alder Street. Sí, mándame el mensaje.", "Sí"];
    const printed: string[] = [];
    const context: Context = { ...base, folder, language: "es", say: (es) => es, print: (line = "") => void printed.push(line), ask: async () => lines.shift() };
    expect(await converse(rehearsal, model, context)).toBe("agent");
    const [request] = model.requests;
    expect(request?.system).toContain("What you know about Limpieza Arce");
    expect(request?.system).toContain("It is Monday, July 20 at 10:00 AM.");
    expect(request?.tools?.map(({ name }) => name)).toContain("transfer_to_team");
    await rehearsal.finish();
    printed.length = 0;
    showWritten(context, rehearsal.written, "America/Vancouver");
    const text = printed.join("\n");
    expect(text).toContain("Telegram, 987654321, lunes 20 de julio a las 10:00 a. m.\n  Nueva visita");
    expect(text).toContain("Mensaje de texto, +16045550242, jueves 23 de julio a las 2:00 p. m.\n  Hola, Laura. Te recordamos tu visita");
    expect(text).toContain("Mensaje de texto, +16045550242, sábado 25 de julio a las 9:00 a. m.\n  Hola, Laura. Gracias por elegir a Limpieza Arce.");
    expect(rehearsal.rows).toMatchObject([{ Nombre: "Laura Gómez", Resultado: "Nueva visita" }]);
  });

  it("ends when they hang up", async () => {
    const { folder, base } = await commands({ business: { ...own("pinturas-olmo"), notices: { telegram: { chatId: CHAT } } } });
    const inspected = await inspectBusiness(folder, "arce");
    if ("problems" in inspected) throw new Error(inspected.problems.join());
    const rehearsal = await openRehearsal(inspected.business, { now: NOW });
    onTestFinished(() => rehearsal.close());
    const context: Context = { ...base, folder, language: "en", say: (_, en) => en, ask: async () => undefined };
    expect(await converse(rehearsal, new Scripted([]), context)).toBe("caller");
    await rehearsal.finish();
    expect(rehearsal.written).toMatchObject([{ by: "telegram", to: CHAT, text: expect.stringContaining("Llamó y no habló") as string }]);
  });
});
