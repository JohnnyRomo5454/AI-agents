import { describe, expect, it } from "vitest";
import { brightHome } from "../src/index.ts";
import { assistantOf } from "../src/runtime.ts";
import { createPhoneWorld, DAY, example, HOUR, LAURA, MINUTE } from "./phone-world.ts";
import { askToBook, book, messageOf, saidIn, visitIn } from "./phone-scripts.ts";

const OLMO = { "pinturas-olmo": example("pinturas-olmo") };
const ARCE = { "limpieza-arce": example("limpieza-arce") };
const CUMBRE = { "techos-cumbre": example("techos-cumbre") };

describe("a call to a business that only takes messages", () => {
  it("ends as one notice for the team, in its language", async () => {
    const world = await createPhoneWorld({ businesses: OLMO });
    const moments = await world.call("pinturas-olmo", { lines: messageOf("quiero pintar la cerca de mi casa") });
    expect(saidIn(moments)[0]).toBe("Hola, gracias por llamar a Pinturas Olmo. Soy el asistente de IA. Esta llamada se graba. ¿En qué te ayudo? This call is recorded. You can also talk to me in English.");
    expect(saidIn(moments)).toContain("El equipo ya tiene tu recado y te llamará al seis cero cuatro, cinco cinco cinco, cero uno cuatro dos. ¿Te ayudo con algo más?");
    expect(moments.at(-1)).toEqual({ endedBy: "agent" });

    // Not before the actions that were running could end.
    await world.pass(0);
    expect(world.telegram.sent).toEqual([]);
    await world.pass(15_000);
    await world.pass(DAY);
    expect(world.telegram.sent).toEqual([
      {
        to: "100000001",
        text: 'Nuevo recado\n\nLaura Gómez, (604) 555-0142\nLunes 20 de julio a las 10:00 a. m., menos de un minuto\n\nDejó un recado: "quiero pintar la cerca de mi casa".\n\nQué falta: Llámale.\n\nDijo: "Hola, quiero pintar la cerca de mi casa."',
        buttons: [],
      },
    ]);
    expect([world.resend.sent, world.twilio.sent, world.whatsapp.sent, world.alerts.sent, await world.dead("pinturas-olmo")]).toEqual([[], [], [], [], []]);
  });

  it("answers whoever tries it from the browser, before there is a number", async () => {
    const { number: _, ...line } = OLMO["pinturas-olmo"].line ?? {};
    const world = await createPhoneWorld({ businesses: { "pinturas-olmo": { ...OLMO["pinturas-olmo"], line } } });
    await world.call("pinturas-olmo", { from: "", lines: messageOf("quiero pintar la cerca de mi casa") });
    await world.pass(MINUTE);
    expect(world.telegram.sent.map(({ text }) => text.split("\n").slice(0, 3))).toEqual([["Nuevo recado", "", "Laura Gómez, (604) 555-0142 (llamó desde un número oculto)"]]);
  });

  it("does not offer what it cannot do", async () => {
    const world = await createPhoneWorld({ businesses: OLMO });
    const line = world.runtime.phones?.lineOf("pinturas-olmo");
    expect(line?.blueprint.tools).toEqual(["take_message", "report_emergency", "end_call"]);
    expect(line?.blueprint.instructions).toContain("Somebody of the team answers: Monday to Friday, 8:00 AM to 5:00 PM; Saturday, 9:00 AM to 1:00 PM (time of America/Vancouver).");
    expect(line?.blueprint.instructions).toContain("It is closed on: every December 25; every January 1.");
    // The model asks for it all the same.
    const [, , asked] = await world.call("pinturas-olmo", { lines: [{ caller: "Quiero una cita mañana." }, { asks: "book_visit", with: { service: "x" } }] });
    expect(asked).toMatchObject({ answer: { data: { status: "not_done" } } });
  });

  it("says that they spoke of money or of a visit that is not, when the model did it", async () => {
    const world = await createPhoneWorld({ businesses: OLMO });
    await world.call("pinturas-olmo", { lines: [{ caller: "¿Cuánto cuesta pintar una cerca?" }, { agent: "Cuesta 90 dólares, y tu visita está confirmada para mañana." }, { caller: "Gracias, adiós." }] });
    await world.pass(MINUTE);
    const [{ text } = { text: "" }] = world.telegram.sent;
    expect(text).toContain("Llamó y no dejó nada");
    expect(text).toContain("Ojo: Quien llamó puede creer que tiene una visita, y no la tiene.");
    expect(text).toContain('Dijo una cifra que nadie le dio: "Cuesta 90 dólares, y tu visita está confirmada para mañana."');
  });

  it("says nothing of a price or an hour that its owner wrote", async () => {
    const world = await createPhoneWorld({ businesses: ARCE });
    await world.call("limpieza-arce", { lines: [{ caller: "¿Cuánto cuesta una limpieza, y hasta qué hora abren?" }, { agent: "La estándar empieza en 120 dólares, y la profunda en 240 dólares. De lunes a viernes atendemos hasta las 6 de la tarde." }, { caller: "Gracias, adiós." }] });
    await world.pass(MINUTE);
    expect(world.telegram.sent[0]?.text).not.toContain("Ojo");
    await world.call("limpieza-arce", { lines: [{ caller: "¿Cuánto cuesta una limpieza?" }, { agent: "La estándar cuesta 99 dólares." }, { caller: "Gracias, adiós." }] });
    await world.pass(MINUTE);
    expect(world.telegram.sent[1]?.text).toContain("Dijo una cifra que nadie le dio");
  });
});

describe("a call to a business with a calendar", () => {
  it("books it, tells the team in every place, and keeps the call in the sheet", async () => {
    const world = await createPhoneWorld({ businesses: ARCE });
    const moments = await world.call("limpieza-arce", { lines: book(), costUsd: 0.21, durationSeconds: 140 });
    const question = saidIn(moments).find((text) => text.includes("¿"));
    expect(question).toBeDefined();
    expect(saidIn(moments).join(" ")).toContain("y escribirte mensajes de texto sobre esta visita");
    const { code = "" } = visitIn(moments);
    expect(world.google.events("limpieza-arce@group.calendar.test")).toMatchObject([{ summary: "Limpieza profunda: Laura Gómez", start: { dateTime: "2026-07-24T21:00:00.000Z" } }]);

    await world.pass(15_000);
    const what = `Reservó una limpieza profunda para Laura Gómez: viernes 24 de julio a las 2:00 p. m., en 15 Alder Street. Código ${code}.`;
    expect(world.telegram.sent.map(({ to, text }) => [to, text.split("\n\n").slice(0, 3)])).toEqual([["100000002", ["Nueva visita", "Laura Gómez, (604) 555-0142\nLunes 20 de julio a las 10:00 a. m., 2 minutos", what]]]);
    expect(world.resend.emails).toMatchObject([{ from: "Limpieza Arce <llamadas@limpieza-arce.test>", to: "dueno@limpieza-arce.test", subject: "Nueva visita - Limpieza Arce" }]);

    await world.pass(3 * MINUTE);
    const [header, row, ...rest] = world.sheets.grid("Llamadas");
    expect(header).toEqual(["ID", "Fecha", "Hora", "Resultado", "Nombre", "Teléfono", "Correo", "Qué pasó", "Qué falta", "Dijo", "Minutos", "Idioma"]);
    expect(row).toEqual(["call_1#1", "2026-07-20", "10:00", "Nueva visita", "Laura Gómez", "(604) 555-0142", "", what, "", "Hola, necesito una limpieza profunda el viernes a las dos de la tarde.", 2.3, "es"]);
    expect(rest).toEqual([]);
    expect(await world.dead("limpieza-arce")).toEqual([]);
  });

  it("tells it again when something changed after they hung up, and says that it is a correction", async () => {
    const world = await createPhoneWorld({ businesses: ARCE });
    await world.call("limpieza-arce", { callId: "cut", lines: askToBook().slice(0, -1) });
    await world.pass(20_000);
    expect(world.telegram.sent).toHaveLength(1);
    expect(world.telegram.sent[0]?.text).toContain("No llegó a decir que sí");
    // The yes had been said, and its request was late.
    const { transcript = [] } = (await world.runtime.storage.calls.get(world.tenant("limpieza-arce"), "cut"))?.ended ?? {};
    await world.deliver("limpieza-arce")(world.retell.webhook({ type: "tool_requested", callId: "cut", toolCallId: "late", tool: "confirm_action", input: {}, transcript }, world.clock.now()));
    await world.pass(20_000);
    expect(world.telegram.sent).toHaveLength(2);
    expect(world.telegram.sent[1]?.text).toMatch(/^Corrección\. Nueva visita/);
    expect(world.telegram.sent[1]?.text).toContain("La llamada se cortó antes de que oyera el resultado. Dile:");
    // The end of the call, delivered again, says nothing new.
    await world.deliver("limpieza-arce")(world.retell.webhook({ type: "call_ended", callId: "cut", at: world.clock.now().toISOString(), endedBy: "caller", transcript: [], durationSeconds: 9 }, world.clock.now()));
    await world.pass(DAY);
    expect(world.telegram.sent).toHaveLength(2);
    expect(world.sheets.grid("Llamadas")).toHaveLength(2);
  });

  it("does not leave the others without the notice when one place fails, and tries that one again", async () => {
    const world = await createPhoneWorld({ businesses: ARCE });
    world.telegram.failNext({ status: 502, body: {} }, { throws: "timeout" });
    await world.call("limpieza-arce", { lines: messageOf("quiero saber si trabajan en domingo") });
    await world.pass(15_000);
    expect([world.telegram.sent.length, world.resend.emails.length]).toEqual([0, 1]);
    await world.pass(MINUTE);
    await world.pass(MINUTE);
    expect([world.telegram.sent.length, world.resend.emails.length]).toEqual([1, 1]);
  });

  it("tells whoever runs the server when a notice cannot be delivered at all", async () => {
    const world = await createPhoneWorld({ businesses: ARCE });
    world.telegram.failNext({ status: 403, body: { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" } });
    await world.call("limpieza-arce", { lines: messageOf("quiero saber si trabajan en domingo") });
    await world.pass(15_000);
    expect(world.alerts.sent).toMatchObject([{ level: "critical", tenantId: "limpieza-arce", title: "A job failed for good" }]);
    expect(JSON.stringify(world.alerts.sent)).not.toContain("domingo");
    // The rest of the team knows it, once a day.
    expect(world.resend.emails.map(({ subject }) => subject)).toEqual(["Nuevo recado - Limpieza Arce", "Un aviso no llegó - Limpieza Arce"]);
    world.telegram.failNext({ status: 403, body: { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" } });
    await world.call("limpieza-arce", { lines: messageOf("quiero otra cosa") });
    await world.pass(15_000);
    expect(world.resend.emails).toHaveLength(3);
  });

  it("says that a notice may be repeated when nobody knows whether the first one arrived", async () => {
    const world = await createPhoneWorld({ businesses: OLMO });
    world.telegram.failNext({ throws: "timeout" });
    await world.call("pinturas-olmo", { lines: messageOf("quiero pintar mi sala") });
    await world.pass(15_000);
    await world.pass(MINUTE);
    expect(world.telegram.sent.map(({ text }) => text.split("\n")[0])).toEqual(["Posible repetido. Nuevo recado"]);
  });

  it("gives the notice that was waiting to who reads them now, when the place changed in the file", async () => {
    const world = await createPhoneWorld({ businesses: OLMO });
    world.telegram.failNext({ status: 502, body: {} });
    await world.call("pinturas-olmo", { lines: messageOf("quiero pintar mi sala") });
    await world.pass(15_000);
    expect(world.telegram.sent).toEqual([]);
    const business = example("pinturas-olmo");
    const { runtime, createWorker } = world.create({ "pinturas-olmo": { ...business, notices: { telegram: { chatId: "100000009" } } } });
    await runtime.phones?.prepare();
    world.clock.advance(MINUTE);
    await createWorker({}).runDue();
    expect(world.telegram.sent.map(({ to }) => to)).toEqual(["100000009"]);
  });
});

describe("a business that only wants to be told of what matters, by WhatsApp", () => {
  it("gets the four parts of its template, and nothing about a question that was answered", async () => {
    const world = await createPhoneWorld({ businesses: CUMBRE });
    await world.call("techos-cumbre", { from: "+12145550142", lines: [{ caller: "¿Ustedes limpian canaletas?" }, { agent: "No, solo techos." }, { caller: "Bueno, gracias." }] });
    await world.pass(MINUTE);
    expect(world.whatsapp.sent).toEqual([]);
    await world.call("techos-cumbre", { from: "+12145550142", lines: messageOf("quiero una revisión del techo", { phone: "214 555 0142" }) });
    await world.pass(MINUTE);
    expect(world.whatsapp.sent).toEqual([
      {
        to: "12145550111",
        text: 'aviso_de_llamada (es) | Nuevo recado | Laura Gómez, (214) 555-0142. Lunes 20 de julio a las 12:01 p. m., menos de un minuto | Dejó un recado: "quiero una revisión del techo". | Llámale.',
        buttons: [],
      },
    ]);
  });

  it("passes what is urgent for it to the person on duty, also at three in the morning", async () => {
    // Monday, 3:00 in Dallas.
    const world = await createPhoneWorld({ businesses: CUMBRE, now: "2026-07-20T08:00:00.000Z" });
    const urgent = await world.call("techos-cumbre", {
      from: "+12145550142",
      lines: [
        { caller: "Se está metiendo el agua a la sala, por el techo." },
        { asks: "take_message", with: { about: "Entra agua a la sala", phone: "214 555 0142", isUrgent: true } },
        { caller: "Pásame con alguien, por favor." },
        { asks: "request_human", with: { reason: "customer_asked" } },
      ],
    });
    expect(urgent.at(-1)).toEqual({ endedBy: "transfer", to: "transfer_to_on_duty" });
    // Whoever only wants to talk waits for the morning.
    const other = await world.call("techos-cumbre", { from: "+12145550143", lines: [{ caller: "Quiero hablar con una persona." }, { asks: "request_human", with: { reason: "customer_asked" } }, { caller: "Ok." }] });
    expect(other.at(-1)).toEqual({ endedBy: "caller" });
    expect(saidIn(other).at(-1)).toMatch(/recado/);
    await world.pass(MINUTE);
    expect(world.whatsapp.sent[0]?.text).toContain("| Urgente. Nuevo recado |");
    expect(world.whatsapp.sent[0]?.text).toContain("Llámale ahora: dijo que es urgente.");
  });
});

describe("who asked for something and left no message", () => {
  const important = { "limpieza-arce": { ...ARCE["limpieza-arce"], notices: { ...ARCE["limpieza-arce"].notices, of: "important_calls" as const } } };
  it.each([
    ["Necesito una limpieza para el lunes. Soy Ari, llámenme al 604 555 0143."],
    ["Please call back about the kitchen. Ari, 604 555 0143."],
  ])("is told to the team with their words and their phone: %s", async (said) => {
    const world = await createPhoneWorld({ businesses: important });
    await world.call("limpieza-arce", { lines: [{ caller: said }] });
    await world.pass(MINUTE);
    const [{ text = "" } = {}] = world.telegram.sent;
    expect(text).toMatch(/^Pidió algo y no dejó recado\n/);
    expect(text).toContain(`Pidió esto: "${said}"`);
    expect(text).toContain("Qué falta: Llámale.");
    expect(text).not.toContain("No se hizo nada");
    // Once is enough.
    expect(text.split(said)).toHaveLength(2);
    expect(text).toContain("(604) 555-0143 (llamó desde (604) 555-0142)");
  });
  it.each([["Perdón, me equivoqué de número."], ["¿Abren los domingos?"], ["Hola"]])("is not when they asked for nothing: %s", async (said) => {
    const world = await createPhoneWorld({ businesses: important });
    await world.call("limpieza-arce", { lines: [{ caller: said }] });
    await world.pass(MINUTE);
    expect(world.telegram.sent).toEqual([]);
  });
  it("shows the phone that they corrected, and a question about how it ends is no mistake", async () => {
    const world = await createPhoneWorld({ businesses: OLMO });
    await world.call("pinturas-olmo", {
      lines: [
        { caller: "Llamo por la cerca. Me pueden llamar al 604 555 0141." },
        { agent: "¿Acaba en 41?" },
        { caller: "No, 42." },
        { asks: "take_message", with: { about: "Quiere pintar la cerca", name: "Ari", phone: "604 555 0142" } },
        { caller: "Gracias, adiós." },
      ],
    });
    await world.pass(MINUTE);
    const [{ text = "" } = {}] = world.telegram.sent;
    expect(text).not.toContain("Ojo");
    expect(text).toContain("(Después lo corrigió: (604) 555-0142)");
  });
});

describe("a message about a visit", () => {
  it("says that the day has to be confirmed, not only to call", async () => {
    const world = await createPhoneWorld({ businesses: OLMO });
    await world.call("pinturas-olmo", { lines: [{ caller: "Quiero pintar mi sala el miércoles a las tres" }, { asks: "take_message", with: { about: "Pintar la sala el miércoles a las tres", name: "Ari", phone: "604 555 0142", visitFor: "el miércoles a las tres" } }] });
    await world.pass(MINUTE);
    const [{ text = "" } = {}] = world.telegram.sent;
    expect(text).toContain("Qué falta: Confírmale la cita (el miércoles a las tres). Todavía no está reservada.");
    expect(text).not.toContain("Llámale");
  });
});

describe("a business that starts its visits later than it opens", () => {
  it("does not book before that hour, although it is open", async () => {
    const { visits, ...rest } = ARCE["limpieza-arce"];
    if (visits === undefined) throw new Error("It has visits");
    const world = await createPhoneWorld({ businesses: { "limpieza-arce": { ...rest, visits: { ...visits, firstStart: "12:00" } } } });
    const slots = await world.runtime.phones?.lineOf("limpieza-arce")?.calendar?.findSlots(world.tenant("limpieza-arce"), { service: visits.services[0]?.name ?? "", from: "2026-07-22T07:00:00.000Z", to: "2026-07-23T07:00:00.000Z" });
    // Noon in Vancouver.
    expect(slots?.[0]?.startsAt).toBe("2026-07-22T19:00:00.000Z");
  });
});

describe("the doors of the phone", () => {
  it("open only for the platform of that business, with its signature", async () => {
    const world = await createPhoneWorld({ businesses: OLMO });
    const started = world.retell.webhook({ type: "call_started", callId: "c1", from: LAURA, to: "", at: world.clock.now().toISOString() }, world.clock.now());
    const status = async (path: string, request = started) => (await world.deliverTo(path, request)).status;
    expect(await status("/v1/voice/retell/pinturas-olmo")).toBe(200);
    for (const path of ["/v1/voice/retell/nobody", "/v1/voice/vapi/pinturas-olmo", "/v1/voice/retell/Pinturas-Olmo", "/v1/texts/pinturas-olmo"]) expect(await status(path), path).toBe(401);
    expect(await status("/v1/voice/retell/pinturas-olmo", { ...started, headers: {} })).toBe(401);
    expect(await status("/v1/voice/retell/pinturas-olmo/incoming", { ...started, headers: {} })).toBe(401);
    expect(await status("/v1/voice/retell/pinturas-olmo", world.retell.signed({ nothing: true }, world.clock.now()))).toBe(400);
    const wrong = await world.deliverTo("/v1/voice/retell/nobody", started);
    // The same words for one that is not here and for one with a wrong signature.
    expect(await wrong.json()).toEqual(await (await world.deliverTo("/v1/voice/retell/pinturas-olmo", { ...started, headers: {} })).json());
  });

  it("take a long call, and not a flood", async () => {
    const world = await createPhoneWorld({ businesses: OLMO });
    const turns = (count: number) => Array.from({ length: count }, (_, index) => ({ speaker: index % 2 === 0 ? ("agent" as const) : ("caller" as const), text: "palabra ".repeat(100), atSeconds: index }));
    const ended = (count: number) => world.retell.webhook({ type: "call_ended", callId: `long-${count}`, at: world.clock.now().toISOString(), endedBy: "caller", transcript: turns(count), durationSeconds: 600 }, world.clock.now());
    expect((await world.deliverTo("/v1/voice/retell/pinturas-olmo", ended(300))).status).toBe(200);
    expect((await world.deliverTo("/v1/voice/retell/pinturas-olmo", ended(6000))).status).toBe(413);
  });

  it("do not let a number call without end, nor one that is blocked", async () => {
    const business = example("pinturas-olmo");
    const world = await createPhoneWorld({ businesses: { "pinturas-olmo": { ...business, line: { ...business.line, maxCallsPerHour: 3, blocked: ["+16045550199"] } } } });
    const accepts = async (from: string) => JSON.stringify(await world.deliver("pinturas-olmo/incoming")(world.retell.incoming(from, "", world.clock.now()))) === '{"call_inbound":{}}';
    expect(await accepts("+16045550199")).toBe(false);
    // It passed a call to a phone that sends its calls back to it.
    expect(await accepts("+16045550160")).toBe(false);
    expect([await accepts(LAURA), await accepts(LAURA), await accepts(LAURA), await accepts(LAURA)]).toEqual([true, true, true, false]);
    expect(await accepts("+16045550143")).toBe(true);
    // Behind a hidden number there can be many people.
    const hidden = [];
    for (let index = 0; index < 10; index++) hidden.push(await accepts(""));
    expect(hidden.filter(Boolean)).toHaveLength(9);
    world.clock.advance(HOUR);
    expect(await accepts(LAURA)).toBe(true);
  });
});

describe("starting with the same folder again", () => {
  it("keeps the assistant when the file did not change, and makes another version when it did", async () => {
    const world = await createPhoneWorld({ businesses: OLMO });
    const versionWith = async (files: typeof OLMO) => {
      const { runtime } = world.create(files);
      await runtime.phones?.prepare();
      return runtime.phones?.lineOf("pinturas-olmo")?.blueprint.version;
    };
    expect(await versionWith(OLMO)).toBe(1);
    const changed = { "pinturas-olmo": { ...OLMO["pinturas-olmo"], knows: ["Ahora también pintan techos."] } };
    expect(await Promise.all([versionWith(changed), versionWith(changed)])).toEqual([2, 2]);
    expect(await versionWith(changed)).toBe(2);
  });

  it.each([
    { es: "Hola, soy el asistente virtual.", en: "Hi, I'm the virtual assistant." },
    { es: "Hola, le atiende una IA.", en: "Hi, this is an AI." },
    { es: "Soy la asistente automática." },
  ])("starts with any greeting that the file accepts: %j", async (greets) => {
    const world = await createPhoneWorld({ businesses: { "pinturas-olmo": { ...OLMO["pinturas-olmo"], greets } } });
    await expect(world.runtime.phones?.prepare()).resolves.not.toThrow();
    expect(world.runtime.phones?.lineOf("pinturas-olmo")?.blueprint.greeting.es).toContain(greets.es);
  });

  it("keeps the notices of a business whose folder was taken away, and sends them once when it is back", async () => {
    const world = await createPhoneWorld({ businesses: { ...OLMO, ...ARCE } });
    await world.call("pinturas-olmo", { lines: messageOf("quiero pintar mi sala") });
    const { runtime, createWorker } = world.create(ARCE);
    await runtime.phones?.prepare();
    world.clock.advance(MINUTE);
    await createWorker({}).runDue();
    expect(world.telegram.sent).toEqual([]);
    expect(await world.dead("pinturas-olmo")).toHaveLength(1);
    expect(world.alerts.sent).toMatchObject([{ level: "critical", tenantId: "pinturas-olmo" }]);
    for (const _ of ["it is back", "and it starts again"]) {
      const back = world.create({ ...OLMO, ...ARCE });
      await back.runtime.phones?.prepare();
      world.clock.advance(MINUTE);
      await back.createWorker({}).runDue();
    }
    expect(world.telegram.sent).toHaveLength(1);
    expect(world.telegram.sent[0]?.text).toContain("quiero pintar mi sala");
    expect(await world.dead("pinturas-olmo")).toEqual([]);
  });

  it("goes on passing the calls of a month that reached its limit, after erasing who spent it", async () => {
    const limit = { minutesPerMonth: 1, warnAt: 0.8, usdPerMinute: 0.13, whenReached: { callsGoTo: "+16045550123" } };
    const world = await createPhoneWorld({ businesses: { "pinturas-olmo": { ...OLMO["pinturas-olmo"], limit } } });
    await world.call("pinturas-olmo", { callId: "long", durationSeconds: 75, lines: messageOf("quiero pintar mi sala") });
    await world.pass(MINUTE);
    const tenantId = world.tenant("pinturas-olmo");
    const goesTo = () => world.runtime.storage.forServer(tenantId, (_, { phone }) => phone.passesTo());
    expect(await goesTo()).toBe("+16045550123");
    await world.runtime.storage.forTenant(tenantId, (store) => store.privacy.eraseCustomer("voice", "long"));
    await world.runtime.phones?.prepare();
    await world.pass(MINUTE);
    expect(await goesTo()).toBe("+16045550123");
  });

  it("forgets everything of a person who asks for it, also what was waiting", async () => {
    const world = await createPhoneWorld({ businesses: ARCE });
    await world.call("limpieza-arce", { callId: "of-laura", lines: book() });
    const tenantId = world.tenant("limpieza-arce");
    const counts = await world.runtime.storage.forTenant(tenantId, (store) => store.privacy.eraseCustomer("voice", "of-laura"));
    expect(counts.conversations).toBe(1);
    await world.pass(DAY);
    await world.pass(6 * DAY);
    expect([world.resend.emails.filter(({ text }) => text.includes("Laura")), world.twilio.sent]).toEqual([[], []]);
  });
});

it("keeps an existing chat agent and its registry when the phone folder is added", async () => {
  const ID = "limpieza-arce";
  const world = await createPhoneWorld({ businesses: {} });
  const tenantId = world.tenant(ID);
  const { storage } = world.runtime;
  await storage.saveTenant(tenantId, { name: ID, dailyBudgetUsd: 5, retentionDays: 90 });
  const existing = await storage.forTenant(tenantId, ({ agents }) =>
    agents.save({ ...brightHome.blueprint, id: "chat", tools: ["search_knowledge"], collections: [] }),
  );
  const { runtime } = world.create({ [ID]: example(ID) });
  await runtime.phones?.prepare();
  expect(await storage.forTenant(tenantId, ({ agents }) => agents.get("chat"))).toEqual(existing);
  expect(runtime.phones?.lineOf(ID)?.blueprint.id).toBe("receptionist");
  expect(assistantOf(runtime, tenantId, "chat").engine).toBe(runtime.engine);
});
