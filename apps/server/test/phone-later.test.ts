/** What happens hours or days after a call: texts to customers, the limit of the month and the summary of the week. */
import type { RawRequest } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import type { WrittenBusiness } from "../src/phone/business-file.ts";
import { textable } from "../src/phone/e164.ts";
import { dayAfter, dayBefore, monthOf, nextWeekly } from "../src/phone/when.ts";
import { firstNameOf, withoutLinks } from "../src/phone/words.ts";
import { book, messageOf, visitIn } from "./phone-scripts.ts";
import { createPhoneWorld, DAY, example, HOUR, LAURA, MINUTE, PUBLIC_URL, type PhoneWorld } from "./phone-world.ts";

const arce = example("limpieza-arce");
const ARCE = { "limpieza-arce": arce };
/** Without what repeats every week, which would be in every count. */
const quiet = (more: Partial<WrittenBusiness> = {}): Record<string, WrittenBusiness> => {
  const { weeklySummary: _, ...rest } = arce;
  return { "limpieza-arce": { ...rest, ...more } };
};
const CALENDAR = "limpieza-arce@group.calendar.test";
const nobody = [{ caller: "¿Aló?" }];

describe("texts about a visit", () => {
  it("remind it a day before, and ask how it went when it is over: once each", async () => {
    const world = await createPhoneWorld({ businesses: quiet() });
    await world.call("limpieza-arce", { lines: book() });
    // Friday at 14:00: until Thursday at 14:00, nothing.
    await world.passUntil("2026-07-23T20:59:00.000Z");
    expect(world.twilio.sent).toEqual([]);
    await world.passUntil("2026-07-23T21:00:00.000Z");
    expect(world.twilio.sent).toEqual([
      { to: LAURA, text: "Hola, Laura. Te recordamos tu visita con Limpieza Arce: viernes 24 de julio a las 2:00 p. m. Si necesitas cambiarla, responde a este mensaje. Para no recibir más mensajes, responde ALTO.", buttons: [] },
    ]);
    // It ends at 18:00, and three hours later it is 21:00: too late to write to anybody.
    await world.passUntil("2026-07-25T04:30:00.000Z");
    await world.passUntil("2026-07-25T15:59:00.000Z");
    expect(world.twilio.sent).toHaveLength(1);
    await world.passUntil("2026-07-25T16:00:00.000Z");
    expect(world.twilio.sent.slice(1)).toEqual([
      { to: LAURA, text: "Hola, Laura. Gracias por elegir a Limpieza Arce. Si tienes un minuto, cuéntanos cómo te fue: https://g.page/r/limpieza-arce-demo/review Para no recibir más mensajes, responde ALTO.", buttons: [] },
    ]);
    await world.pass(30 * DAY);
    expect(world.twilio.sent).toHaveLength(2);
  });

  it("are not sent to who did not say yes to them", async () => {
    const world = await createPhoneWorld({ businesses: quiet() });
    await world.call("limpieza-arce", { lines: book({ mayText: false }) });
    await world.pass(30 * DAY);
    expect(world.twilio.sent).toEqual([]);
  });

  it("follow the visit when the team moves it by hand, and stop when it is cancelled", async () => {
    const world = await createPhoneWorld({ businesses: quiet() });
    const { code } = visitIn(await world.call("limpieza-arce", { lines: book() }));
    const [event] = world.google.events(CALENDAR);
    if (event === undefined) throw new Error("There is no visit");
    // To Monday at 10:00.
    Object.assign(event, { start: { dateTime: "2026-07-27T17:00:00.000Z" }, end: { dateTime: "2026-07-27T21:00:00.000Z" } });
    await world.passUntil("2026-07-24T21:00:00.000Z");
    expect(world.twilio.sent).toEqual([]);
    await world.passUntil("2026-07-26T17:00:00.000Z");
    expect(world.twilio.sent.map(({ text }) => text)).toEqual([expect.stringContaining("lunes 27 de julio a las 10:00 a. m.") as string]);
    await world.runtime.phones?.lineOf("limpieza-arce")?.calendar?.cancel(world.tenant("limpieza-arce"), code ?? "", "by-hand");
    await world.pass(30 * DAY);
    expect(world.twilio.sent).toHaveLength(1);
  });

  it("ask for a review once, however many visits they have", async () => {
    const world = await createPhoneWorld({ businesses: quiet() });
    await world.call("limpieza-arce", { lines: book({ when: "el viernes a las dos de la tarde" }) });
    await world.passUntil("2026-07-28T17:00:00.000Z");
    await world.call("limpieza-arce", { lines: book({ when: "el viernes a las dos de la tarde" }) });
    await world.passUntil("2026-08-05T17:00:00.000Z");
    expect(world.twilio.sent.map(({ text }) => (text.includes("review") ? "review" : "reminder"))).toEqual(["reminder", "review", "reminder"]);
  });

  it("do not leave when this server was stopped until it was too late", async () => {
    const world = await createPhoneWorld({ businesses: quiet() });
    await world.call("limpieza-arce", { lines: book() });
    // Ten minutes before the visit, and then a month later.
    await world.jump("2026-07-24T20:50:00.000Z");
    expect(world.twilio.sent).toEqual([]);
    await world.jump("2026-08-24T20:50:00.000Z");
    expect(world.twilio.sent).toEqual([]);
  });

  it("never leave twice when nobody knows whether the first one arrived, and leave later when it surely did not", async () => {
    const world = await createPhoneWorld({ businesses: quiet() });
    await world.call("limpieza-arce", { lines: book() });
    world.twilio.failNext({ throws: "timeout" });
    await world.passUntil("2026-07-23T21:00:00.000Z");
    await world.pass(HOUR);
    expect(world.twilio.sent).toEqual([]);
    world.twilio.failNext({ status: 429, body: { code: 20429 } });
    await world.passUntil("2026-07-25T16:00:00.000Z");
    expect(world.twilio.sent).toEqual([]);
    await world.pass(MINUTE);
    expect(world.twilio.sent).toHaveLength(1);
    expect(await world.dead("limpieza-arce")).toEqual([]);
  });

  it("stop when they ask for it, in either language, and start again when they ask for that", async () => {
    const world = await createPhoneWorld({ businesses: quiet() });
    const write = async (text: string, id: string) => world.deliverTo("/v1/texts/limpieza-arce", world.twilio.webhook(`${PUBLIC_URL}/v1/texts/limpieza-arce`, { MessageSid: id, From: LAURA, Body: text }));
    await world.call("limpieza-arce", { lines: book() });
    const stopped = await write("Alto", "SM1");
    expect(stopped.headers.get("content-type")).toContain("text/xml");
    expect(await stopped.text()).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Message>Listo. No recibirás más mensajes de Limpieza Arce. Done. You will get no more messages from Limpieza Arce.</Message></Response>');
    await world.passUntil("2026-07-23T22:00:00.000Z");
    expect(world.twilio.sent).toEqual([]);
    expect(await (await write("Start", "SM2")).text()).toBe('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
    await world.passUntil("2026-07-25T16:00:00.000Z");
    expect(world.twilio.sent).toHaveLength(1);
  });

  it("bring what they answer to the team, once, and only when Twilio says it", async () => {
    const world = await createPhoneWorld({ businesses: quiet() });
    const url = `${PUBLIC_URL}/v1/texts/limpieza-arce`;
    const answered = world.twilio.webhook(url, { MessageSid: "SM9", From: LAURA, Body: "¿Pueden venir a las 4? <b>Miren</b> pagos-seguros.example/entrar" });
    for (const request of [answered, answered]) expect((await world.deliverTo("/v1/texts/limpieza-arce", request)).status).toBe(200);
    const forged: RawRequest = { ...answered, headers: { ...answered.headers, "x-twilio-signature": "AAAA" } };
    expect((await world.deliverTo("/v1/texts/limpieza-arce", forged)).status).toBe(401);
    await world.pass(MINUTE);
    expect(world.telegram.sent.map(({ text }) => text)).toEqual(['Respondieron a un mensaje\n\n(604) 555-0142.\n\n"¿Pueden venir a las 4? <b>Miren</b> pagos-seguros(punto)example/entrar"\n\nQué falta: Respóndele tú: el asistente no contesta mensajes de texto.']);
  });
});

describe("a missed call", () => {
  const missed = (world: PhoneWorld, more: { from?: string } = {}) => world.call("limpieza-arce", { lines: nobody, ...more });

  it("gets one text, and not another one the same day", async () => {
    const world = await createPhoneWorld({ businesses: quiet() });
    await missed(world);
    await world.pass(MINUTE);
    expect(world.twilio.sent).toEqual([]);
    await world.pass(MINUTE);
    expect(world.twilio.sent).toEqual([{ to: LAURA, text: "Hola, somos Limpieza Arce. Vimos tu llamada y no alcanzamos a ayudarte. ¿Qué necesitas? Puedes responder aquí. Para no recibir más mensajes, responde ALTO.", buttons: [] }]);
    await missed(world);
    await world.pass(HOUR);
    expect(world.twilio.sent).toHaveLength(1);
    await world.pass(DAY);
    await missed(world);
    await world.pass(HOUR);
    expect(world.twilio.sent).toHaveLength(2);
  });

  it("gets none when they called again and got what they wanted, or when nobody can be written to", async () => {
    const world = await createPhoneWorld({ businesses: quiet() });
    await missed(world);
    await world.call("limpieza-arce", { lines: messageOf("quiero una limpieza") });
    // Hidden, of another country, and one that is no phone.
    for (const from of ["", "anonymous", "+447700900123", "+18765550142", "+16040550142"]) await missed(world, { from });
    await world.pass(HOUR);
    expect(world.twilio.sent).toEqual([]);
  });

  it("waits for the morning when it was at night", async () => {
    // Monday, 23:00 in Vancouver.
    const world = await createPhoneWorld({ businesses: quiet(), now: "2026-07-21T06:00:00.000Z" });
    await missed(world);
    await world.passUntil("2026-07-21T15:59:00.000Z");
    expect(world.twilio.sent).toEqual([]);
    await world.passUntil("2026-07-21T16:00:00.000Z");
    expect(world.twilio.sent).toHaveLength(1);
  });

  it("has a top for each day, and whoever runs the server is told once", async () => {
    const world = await createPhoneWorld({ businesses: quiet() });
    for (let index = 0; index < 203; index++) await missed(world, { from: `+1604555${String(1000 + index)}` });
    await world.pass(HOUR);
    expect(world.twilio.sent).toHaveLength(200);
    expect(world.alerts.sent.map(({ title }) => title)).toEqual(["Too many texts in one day"]);
  }, 120_000);

  it("is off for a business that does not ask for it", async () => {
    const world = await createPhoneWorld({ businesses: { "pinturas-olmo": example("pinturas-olmo") } });
    await world.call("pinturas-olmo", { lines: nobody });
    await world.pass(DAY);
    expect(world.twilio.sent).toEqual([]);
  });

  it("goes by WhatsApp with the template of the business", async () => {
    const template = { name: "llamada_perdida", language: "es" };
    const world = await createPhoneWorld({ businesses: quiet({ texts: { by: { whatsapp: { missedCall: template } }, missedCall: true } }) });
    await missed(world);
    await world.pass(HOUR);
    expect(world.whatsapp.sent).toEqual([{ to: "16045550142", text: "llamada_perdida (es) | Limpieza Arce", buttons: [] }]);
  });
});

describe("the limit of the month", () => {
  const LINE = "+16045550150";
  const fallback = (world: PhoneWorld): unknown => {
    const { fallback_number: to, inbound_fallback_enabled: isOn } = world.retell.numbers.get(LINE) ?? {};
    return isOn === true ? to : null;
  };
  const talk = (world: PhoneWorld, minutes: number) => world.call("limpieza-arce", { lines: messageOf("quiero saber algo"), durationSeconds: minutes * 60 });
  const notices = (world: PhoneWorld): string[] => world.telegram.sent.map(({ text }) => text).filter((text) => !text.startsWith("Nuevo recado"));

  it("is told when it is near, and when it is reached the calls go to a phone until the next month", async () => {
    const world = await createPhoneWorld({ businesses: quiet({ limit: { minutesPerMonth: 100, whenReached: { callsGoTo: "+16045550101" } } }) });
    await talk(world, 79);
    await world.pass(MINUTE);
    expect([notices(world), fallback(world)]).toEqual([[], null]);
    await talk(world, 5);
    await talk(world, 5);
    await world.pass(MINUTE);
    expect(notices(world)).toEqual([
      "El límite del mes está cerca\n\nTu asistente telefónico\n\nEste mes van 89 de 100 minutos, unos US$12.\n\nQué falta: Si se llega al límite, las llamadas irán directo al (604) 555-0101 hasta el sábado 1 de agosto. Para evitarlo, sube el límite.",
    ]);
    expect(fallback(world)).toBeNull();
    await talk(world, 12);
    await world.pass(MINUTE);
    expect(fallback(world)).toBe("+16045550101");
    expect(notices(world).slice(1)).toEqual([
      "Se llegó al límite del mes\n\nTu asistente telefónico\n\nEste mes van 101 de 100 minutos, unos US$13.\n\nQué falta: Desde ahora las llamadas van directo al (604) 555-0101, hasta el sábado 1 de agosto. Para que el asistente vuelva antes, sube el límite.",
    ]);

    // July 31, 23:59 in Vancouver, and a minute later.
    await world.passUntil("2026-08-01T06:59:00.000Z");
    expect(fallback(world)).toBe("+16045550101");
    await world.passUntil("2026-08-01T07:00:30.000Z");
    expect(fallback(world)).toBeNull();
    expect(notices(world).slice(2)).toEqual(["El asistente vuelve a contestar\n\nTu asistente telefónico\n\nLas llamadas ya no van directo a tu teléfono."]);
    await talk(world, 5);
    await world.pass(DAY);
    expect(notices(world)).toHaveLength(3);
    expect(world.retell.requests.filter(({ method }) => method === "PATCH")).toHaveLength(3);
  });

  it("goes on answering when the business prefers it, and counts what the platform says that each call cost", async () => {
    const world = await createPhoneWorld({ businesses: quiet({ limit: { minutesPerMonth: 10, whenReached: "keep_answering" } }) });
    await world.call("limpieza-arce", { lines: messageOf("quiero saber algo"), durationSeconds: 11 * 60, costUsd: 3.3 });
    await world.pass(MINUTE);
    expect(notices(world)).toEqual(["Se llegó al límite del mes\n\nTu asistente telefónico\n\nEste mes van 11 de 10 minutos, unos US$3.30.\n\nQué falta: El asistente sigue contestando, y el consumo sigue subiendo."]);
    expect(world.retell.requests).toEqual([]);
  });

  it("passes the next calls while the ones that spend the last minutes are still going on", async () => {
    const world = await createPhoneWorld({ businesses: quiet({ limit: { minutesPerMonth: 10, whenReached: { callsGoTo: "+16045550101" } } }) });
    const start = (callId: string) => world.deliver("limpieza-arce")(world.retell.webhook({ type: "call_started", callId, from: LAURA, to: LINE, at: world.clock.now().toISOString() }, world.clock.now()));
    await Promise.all([start("one"), start("two"), start("three")]);
    for (let minute = 0; minute < 3; minute++) await world.pass(MINUTE);
    expect(fallback(world)).toBeNull();
    for (let minute = 0; minute < 2; minute++) await world.pass(MINUTE);
    // Three calls, more than three minutes each, and none has ended.
    expect(fallback(world)).toBe("+16045550101");
  });

  it("puts the platform as it should be when the server starts, also when its database forgot it", async () => {
    const files = quiet({ limit: { minutesPerMonth: 10, whenReached: { callsGoTo: "+16045550101" } } });
    const world = await createPhoneWorld({ businesses: files });
    // A copy of before the limit was restored: the platform still passes the calls.
    await world.runtime.phones?.lineOf("limpieza-arce")?.passCallsTo?.("+16045550101");
    expect(fallback(world)).toBe("+16045550101");
    const { runtime, createWorker } = world.create(files);
    await runtime.phones?.prepare();
    await createWorker({}).runDue();
    expect(fallback(world)).toBeNull();
    expect(notices(world)).toEqual([]);
  });

  it("does not say that the calls are passed until they are, and tries again", async () => {
    const world = await createPhoneWorld({ businesses: quiet({ limit: { minutesPerMonth: 10, whenReached: { callsGoTo: "+16045550101" } } }) });
    // The start of the server looked at the platform.
    await world.pass(0);
    world.retell.failNext(500, 500, 500);
    await talk(world, 11);
    await world.pass(0);
    expect([fallback(world), notices(world)]).toEqual([null, []]);
    await world.pass(MINUTE);
    await world.pass(MINUTE);
    expect(fallback(world)).toBe("+16045550101");
    expect(notices(world)).toHaveLength(1);
  });

  it("comes back at once when the limit is raised, or taken away, and the server starts again", async () => {
    const world = await createPhoneWorld({ businesses: quiet({ limit: { minutesPerMonth: 10, whenReached: { callsGoTo: "+16045550101" } } }) });
    await talk(world, 11);
    await world.pass(MINUTE);
    expect(fallback(world)).toBe("+16045550101");
    const { limit: _, ...without } = quiet()["limpieza-arce"] ?? arce;
    const { runtime, createWorker } = world.create({ "limpieza-arce": without });
    await runtime.phones?.prepare();
    await createWorker({}).runDue();
    expect(fallback(world)).toBeNull();
  });
});

describe("the summary of the week", () => {
  it("arrives on its day with what happened, and the next one is waiting", async () => {
    const world = await createPhoneWorld({ businesses: ARCE });
    await world.call("limpieza-arce", { lines: book(), durationSeconds: 180 });
    await world.call("limpieza-arce", { lines: messageOf("quiero saber si trabajan en domingo"), durationSeconds: 120, from: "+16045550143" });
    // Wednesday at 22:00.
    await world.passUntil("2026-07-23T05:00:00.000Z");
    await world.call("limpieza-arce", { lines: nobody, from: "+16045550144" });
    await world.passUntil("2026-07-27T14:59:00.000Z");
    const summaries = (): string[] => world.telegram.sent.map(({ text }) => text).filter((text) => text.startsWith("Resumen"));
    expect(summaries()).toEqual([]);
    await world.passUntil("2026-07-27T15:00:00.000Z");
    expect(summaries()).toEqual([
      "Resumen de la semana\n\nDel lunes 20 de julio al domingo 26 de julio.\n\n3 llamadas, 5 minutos. 1 fuera de tu horario. La semana anterior: 0.\n\n1 visita reservada\n1 recado\n1 colgó sin decir qué necesitaba\n\nEste mes van 5 de 300 minutos.",
    ]);
    await world.pass(7 * DAY);
    expect(summaries()).toHaveLength(2);
    expect(summaries()[1]).toContain("No llamó nadie. La semana anterior: 3.");
  });
});

describe("moments", () => {
  const zone = "America/Vancouver";
  it("of a month, also around the change of the clock", () => {
    const { name, from, to, nextDay } = monthOf(new Date("2025-12-31T12:00:00Z"), zone);
    expect([name, from.toISOString(), to.toISOString(), nextDay]).toEqual(["2025-12", "2025-12-01T08:00:00.000Z", "2026-01-01T08:00:00.000Z", "2026-01-01"]);
    expect(monthOf(new Date("2025-03-01T07:00:00Z"), zone).name).toBe("2025-02");
    expect(monthOf(new Date("2025-03-15T07:00:00Z"), zone).to.toISOString()).toBe("2025-04-01T07:00:00.000Z");
  });

  it("of a day in which somebody can be written to", () => {
    const at = (text: string) => new Date(text);
    // 7:30, 8:00, 20:59 and 21:00 there.
    expect(dayAfter(at("2026-07-20T14:30:00Z"), zone).toISOString()).toBe("2026-07-20T16:00:00.000Z");
    expect(dayAfter(at("2026-07-20T15:00:00Z"), zone).toISOString()).toBe("2026-07-20T15:00:00.000Z");
    expect(dayAfter(at("2026-07-21T03:59:00Z"), zone).toISOString()).toBe("2026-07-21T03:59:00.000Z");
    expect(dayAfter(at("2026-07-21T04:00:00Z"), zone).toISOString()).toBe("2026-07-21T16:00:00.000Z");
    expect(dayBefore(at("2026-07-20T14:30:00Z"), zone).toISOString()).toBe("2026-07-20T02:00:00.000Z");
    expect(dayBefore(at("2026-07-21T04:00:00Z"), zone).toISOString()).toBe("2026-07-21T02:00:00.000Z");
  });

  it("of every week", () => {
    const next = (now: string) => nextWeekly(new Date(now), "mon", "08:00", zone).moment.toISOString();
    expect(next("2026-07-20T14:59:00Z")).toBe("2026-07-20T15:00:00.000Z");
    expect(next("2026-07-20T15:00:00Z")).toBe("2026-07-27T15:00:00.000Z");
    expect(next("2026-07-26T15:00:00Z")).toBe("2026-07-27T15:00:00.000Z");
  });
});

describe("phones and names that a stranger says", () => {
  it.each([
    ["604 555 0142", "+16045550100", "+16045550142"],
    ["1 (604) 555-0142", "+16045550100", "+16045550142"],
    ["+1 604 555 0142", "+16045550100", "+16045550142"],
    ["555 0142", "+16045550100", undefined],
    ["876 555 0142", "+16045550100", undefined],
    ["876 555 0142", "+18765550100", "+18765550142"],
    ["+44 7700 900123", "+16045550100", undefined],
    ["", "+16045550100", undefined],
    ["098 332 2890", "+593983322800", "+593983322890"],
    ["+593 98 332 2890", "+593983322800", "+593983322890"],
    ["+1 604 555 0142", "+593983322800", undefined],
    ["55 1234 5678", "+525512345600", "+525512345678"],
  ])("%s, for a business at %s, is %s", (said, own, phone) => {
    expect(textable(said, own)).toBe(phone);
  });

  it("only a name goes in a text", () => {
    expect(["Laura Gómez", "O’Brien", "José-Luis Pérez", "laura", "", undefined, "Entra-a-bit.ly/x", "GANASTE$$$ llama", "https://evil.test", "Tu cuenta fue bloqueada"].map(firstNameOf)).toEqual(["Laura", "O’Brien", "José-Luis", "", "", "", "", "", "", "Tu"]);
  });

  it("an address of the web can be read and not opened", () => {
    expect(withoutLinks("Entra a https://bank-login.example.test/a?b=1 o a www.pagos.example.", "es")).toBe("Entra a bank-login(punto)example(punto)test/a?b=1 o a www(punto)pagos(punto)example.");
    expect(withoutLinks("Write to laura@example.test at 3:00 p.m. It is 2.5 km away, at No. 4.", "en")).toBe("Write to laura@example.test at 3:00 p.m. It is 2.5 km away, at No. 4.");
  });
});
