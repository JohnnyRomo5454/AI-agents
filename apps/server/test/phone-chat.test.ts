/** A customer who writes by WhatsApp books in the same calendar as who calls. */
import { MockModel } from "@ai-agents/models";
import { describe, expect, it, vi } from "vitest";
import { connectChannel } from "../src/index.ts";
import { book } from "./phone-scripts.ts";
import { createPhoneWorld, example, LAURA, type PhoneWorldOptions } from "./phone-world.ts";

const ID = "limpieza-arce";
/** Tuesday, July 21, at 10:00 in Vancouver. */
const STARTS = "2026-07-21T17:00:00.000Z";
const VISIT = { service: "Limpieza estándar", startsAt: STARTS, name: "Laura Gómez", phone: LAURA, address: "450 Main Street" };

async function written(steps: Parameters<typeof MockModel.script>[0], businesses: PhoneWorldOptions["businesses"] = { [ID]: example(ID) }) {
  const model = MockModel.script(steps);
  const world = await createPhoneWorld({ model, businesses });
  const { path } = await connectChannel(world.runtime, {
    channel: "whatsapp",
    tenantId: ID,
    agentId: "chat",
    phoneNumberId: world.whatsapp.phoneNumberId,
    appSecret: world.whatsapp.appSecret,
    verifyToken: world.whatsapp.verifyToken,
    accessToken: world.whatsapp.accessToken,
  });
  let count = 0;
  const say = async (...texts: string[]): Promise<void> => {
    await world.deliverTo(path, world.whatsapp.webhook(texts.map((text) => ({ id: `wamid.${++count}`, from: "16045550142", at: world.clock.now(), text }))));
    world.clock.advance(world.runtime.settings.debounceMs);
    await world.worker.runDue();
    world.clock.advance(1000);
    await world.worker.runDue();
  };
  return { ...world, say, path, model };
}

describe("booking by WhatsApp", () => {
  it("asks for a yes, books in the calendar and tells the team", async () => {
    const world = await written([{ calls: [{ name: "book_visit", input: VISIT }] }, { text: "Listo, quedó agendada." }]);

    await world.say("Quiero una limpieza estándar mañana a las diez");
    const question = world.whatsapp.sent.at(-1);
    expect(question?.text).toContain("Laura Gómez");
    expect(question?.buttons.length).toBe(2);
    expect(world.telegram.sent).toHaveLength(0);

    await world.say("sí");
    expect(world.whatsapp.sent.at(-1)?.text).toContain("agendada");
    const notices = world.telegram.sent.map(({ text }) => text).join("\n");
    expect(notices).toContain("Nueva visita por chat");
    expect(notices).toContain("Laura Gómez");

    const line = world.runtime.phones?.lineOf(ID);
    const found = await line?.calendar?.findBookings(world.tenant(ID), { phone: LAURA });
    expect(found?.map(({ startsAt }) => Date.parse(startsAt))).toEqual([Date.parse(STARTS)]);
  });

  it("books nothing and tells nobody when the answer is no", async () => {
    const world = await written([{ calls: [{ name: "book_visit", input: VISIT }] }, { text: "De acuerdo, no la agendo." }]);

    await world.say("Quiero una limpieza estándar mañana a las diez");
    await world.say("no");

    const line = world.runtime.phones?.lineOf(ID);
    expect(await line?.calendar?.findBookings(world.tenant(ID), { phone: LAURA })).toEqual([]);
    expect(world.telegram.sent).toHaveLength(0);
  });

  it("gives the team a message that was left by chat", async () => {
    const world = await written([{ calls: [{ name: "take_message", input: { about: "Quiere una cotización de fin de contrato", name: "Laura Gómez", phone: LAURA } }] }, { text: "Le paso tu recado al equipo." }]);

    await world.say("Necesito una cotización de fin de contrato, soy Laura Gómez, 604 555 0142");

    expect(world.telegram.sent.map(({ text }) => text).join("\n")).toContain("Nuevo recado por chat");
  });

  it("tells the team who asked for a person", async () => {
    const world = await written([]);

    await world.say("Quiero hablar con una persona");

    const notices = world.telegram.sent.map(({ text }) => text).join("\n");
    expect(notices).toContain("Pidió una persona por chat");
    expect(notices).toContain("555");
  });
});

it("never reports a rejected visit as done, even if the model fails and a person takes over", async () => {
  // Sunday is closed. After the confirmation there is no model step left.
  const world = await written([{ calls: [{ name: "book_visit", input: { ...VISIT, startsAt: "2026-07-26T17:00:00.000Z" } }] }]);
  await world.say("Quiero una limpieza el domingo a las diez");
  expect(world.whatsapp.sent.at(-1)?.buttons).toHaveLength(2);
  await world.say("sí");
  expect(await world.runtime.phones?.lineOf(ID)?.calendar?.findBookings(world.tenant(ID), { phone: LAURA })).toEqual([]);
  expect(world.telegram.sent).toHaveLength(0);
  expect.soft(world.whatsapp.sent.at(-1)?.text).not.toContain("Ya quedó hecho");
  await world.say("Quiero hablar con una persona");
  expect(world.telegram.sent.at(-1)?.text).toContain("Hecho: nada");
});

it("reads the rest of a confirmation that the customer sent in two messages", async () => {
  const world = await written([{ calls: [{ name: "book_visit", input: VISIT }] }, { text: "Voy a revisar otra hora." }]);
  await world.say("Una limpieza mañana a las diez");
  expect(world.whatsapp.sent.at(-1)?.buttons).toHaveLength(2);
  await world.say("sí", "pero mejor a las doce");
  expect(await world.runtime.phones?.lineOf(ID)?.calendar?.findBookings(world.tenant(ID), { phone: LAURA })).toEqual([]);
  expect(world.telegram.sent).toHaveLength(0);
});

it("does not accept a yes when WhatsApp could not send the question", async () => {
  const world = await written([{ calls: [{ name: "book_visit", input: VISIT }] }, { text: "Revisemos los datos." }]);
  world.whatsapp.failNext({ status: 400, body: { error: { code: 100 } } });
  await world.say("Necesito una limpieza mañana");
  expect(world.whatsapp.sent).toHaveLength(0);
  await world.say("sí");
  expect(await world.runtime.phones?.lineOf(ID)?.calendar?.findBookings(world.tenant(ID), { phone: LAURA })).toEqual([]);
  expect(world.telegram.sent).toHaveLength(0);
});

const confirm = (name: string, input: unknown) => [{ calls: [{ name, input }] }, { text: "Gracias." }];

it("notifies each destination just once when the same visit is requested and confirmed again", async () => {
  const world = await written([...confirm("book_visit", VISIT), ...confirm("book_visit", VISIT)]);
  for (let attempt = 0; attempt < 2; attempt++) {
    await world.say("Una limpieza mañana a las diez");
    expect(world.whatsapp.sent.at(-1)?.buttons).toHaveLength(2);
    await world.say("sí");
  }
  expect(await world.runtime.phones?.lineOf(ID)?.calendar?.findBookings(world.tenant(ID), { phone: LAURA })).toHaveLength(1);
  expect(world.telegram.sent).toHaveLength(1);
  expect(world.resend.sent).toHaveLength(1);
});

/** Lose the first insert into the notice queue. Sequences, unlike rows, survive a rollback. */
async function failOneNotice(world: Awaited<ReturnType<typeof written>>) {
  await world.db.transaction((sql) => sql.script(`
    create sequence notice_attempts;
    create function fail_once() returns trigger language plpgsql as $$
    begin
      if nextval('notice_attempts') = 1 then raise exception 'temporary failure' using errcode = '40001'; end if;
      return new;
    end $$;
    grant usage on sequence notice_attempts to ai_agents_app;
    create trigger fail_notice before insert on jobs for each row when (new.type = 'phone.send') execute function fail_once();
  `));
}

it("retries a failed notice insert without repeating the booking", async () => {
  const world = await written([...confirm("book_visit", VISIT), { text: "Gracias." }]);
  await world.say("Una limpieza mañana a las diez");
  await failOneNotice(world);
  await world.say("sí");
  await world.pass(10_000);
  expect(await world.runtime.phones?.lineOf(ID)?.calendar?.findBookings(world.tenant(ID), { phone: LAURA })).toHaveLength(1);
  expect(world.telegram.sent).toHaveLength(1);
  expect(world.resend.sent).toHaveLength(1);
  expect(await world.dead(ID)).toEqual([]);
});

it("saves the handoff and its notice together on retry", async () => {
  const world = await written([]);
  await failOneNotice(world);
  await world.say("Quiero hablar con una persona");
  await world.pass(10_000);
  expect(world.telegram.sent).toHaveLength(1);
  expect(world.resend.sent).toHaveLength(1);
  expect(world.whatsapp.sent).toHaveLength(1);
});

it("does not report another cancellation for a visit already cancelled", async () => {
  const proof = { phone: LAURA, email: "laura@example.test", startsAt: STARTS };
  const world = await written([...confirm("book_visit", { ...VISIT, ...proof }), ...confirm("cancel_visit", proof), ...confirm("cancel_visit", proof)]);
  await world.say("Una limpieza mañana a las diez");
  await world.say("sí");
  for (let i = 0; i < 2; i++) {
    await world.say("Cancela mi cita");
    expect(world.whatsapp.sent.at(-1)?.buttons).toHaveLength(2);
    await world.say("sí");
  }
  await world.say("Quiero hablar con una persona");
  expect(world.telegram.sent.at(-1)?.text.match(/cancelar la visita/g)).toHaveLength(1);
});

it("can book again after a visit in the same WhatsApp thread has passed", async () => {
  const next = "2026-07-23T17:00:00.000Z";
  const world = await written([...confirm("book_visit", VISIT), ...confirm("book_visit", { ...VISIT, startsAt: next })]);
  await world.say("Una limpieza mañana a las diez");
  await world.say("sí");
  await world.jump("2026-07-22T17:00:00.000Z");
  await world.say("Otra limpieza mañana a las diez");
  await world.say("sí");
  const visits = await world.runtime.phones?.lineOf(ID)?.calendar?.findBookings(world.tenant(ID), { phone: LAURA });
  expect(visits?.map(({ startsAt }) => startsAt)).toEqual([STARTS, next]);
  expect(world.telegram.sent).toHaveLength(2);
});

it("cancels the live visit after rebooking a cancelled slot", async () => {
  const proof = { phone: LAURA, email: "laura@example.test", startsAt: STARTS };
  const cycle = [...confirm("book_visit", { ...VISIT, ...proof }), ...confirm("cancel_visit", proof)];
  const world = await written([...cycle, ...cycle]);
  for (let i = 0; i < 2; i++) {
    await world.say("Una limpieza mañana a las diez");
    await world.say("sí");
    await world.say("Cancela la cita");
    await world.say("sí");
  }
  expect(await world.runtime.phones?.lineOf(ID)?.calendar?.findBookings(world.tenant(ID), proof)).toMatchObject([{ status: "cancelled" }, { status: "cancelled" }]);
});

it("asks separately before moving or cancelling and records only confirmed changes", async () => {
  const contact = { email: "laura@example.test", phone: LAURA };
  const next = "2026-07-22T17:00:00.000Z";
  const move = confirm("change_visit", { ...contact, startsAt: STARTS, newStartsAt: next });
  const cancel = confirm("cancel_visit", { ...contact, startsAt: next });
  const world = await written([...confirm("book_visit", { ...VISIT, ...contact }), ...move, ...move, ...cancel, ...cancel]);
  const visits = () => world.runtime.phones?.lineOf(ID)?.calendar?.findBookings(world.tenant(ID), contact);
  await world.say("Una limpieza mañana a las diez");
  await world.say("sí", "sí");
  expect(await visits()).toMatchObject([{ startsAt: STARTS, status: "confirmed" }]);
  for (const reply of ["no", "sí"]) {
    await world.say("Mejor el miércoles");
    expect(world.whatsapp.sent.at(-1)?.buttons).toHaveLength(2);
    expect(await visits()).toMatchObject([{ startsAt: STARTS, status: "confirmed" }]);
    await world.say(reply);
  }
  for (const reply of ["no", "sí"]) {
    await world.say("Cancela la visita");
    expect(world.whatsapp.sent.at(-1)?.buttons).toHaveLength(2);
    expect(await visits()).toMatchObject([{ startsAt: next, status: "confirmed" }]);
    await world.say(reply);
  }
  expect(await visits()).toMatchObject([{ startsAt: next, status: "cancelled" }]);
  expect(world.telegram.sent.map(({ text }) => text.split("\n")[0])).toEqual(["Nueva visita por chat", "Visita movida por chat", "Visita cancelada por chat"]);
});

it("uses tomorrow in Vancouver on both sides of midnight UTC, in either language", async () => {
  const times = ["mañana a las diez", "tomorrow at ten"];
  const world = await written(times.flatMap((when) => confirm("find_times", { service: VISIT.service, when })));
  await world.say(times[0]!);
  await world.jump("2026-07-21T04:00:00.000Z"); // still Monday in Vancouver
  await world.say(times[1]!);
  const results = world.model.requests.flatMap(({ messages }) => {
    const last = messages.at(-1);
    return last?.role === "tool" ? last.results.map(({ content }) => JSON.parse(content) as unknown) : [];
  });
  const expected = { match: "exact", options: [{ date: "2026-07-21", time: "10:00", startsAt: STARTS }] };
  expect(results).toMatchObject([expected, expected]);
});

it("handles a redelivered webhook and two yeses on a separate worker", async () => {
  const world = await written(confirm("book_visit", VISIT));
  const second = world.create({ [ID]: example(ID) });
  await second.runtime.phones?.prepare();
  const worker = second.createWorker({});
  const ask = world.whatsapp.webhook([{ id: "wamid.1", from: LAURA.slice(1), at: world.clock.now(), text: "Quiero una limpieza mañana" }]);
  await Promise.all([world.deliverTo(world.path, ask), world.deliverTo(world.path, ask)]);
  world.clock.advance(5000);
  await worker.runDue();
  expect(world.whatsapp.sent).toHaveLength(1);
  expect(world.whatsapp.sent[0]?.buttons).toHaveLength(2);
  world.clock.advance(2000);
  const yes = world.whatsapp.webhook(["wamid.2", "wamid.3"].map((id) => ({ id, from: LAURA.slice(1), at: world.clock.now(), text: "sí" })));
  await world.deliverTo(world.path, yes);
  await world.deliverTo(world.path, yes);
  world.clock.advance(5000);
  await worker.runDue();
  expect(await world.runtime.phones?.lineOf(ID)?.calendar?.findBookings(world.tenant(ID), { phone: LAURA })).toHaveLength(1);
  expect(world.telegram.sent).toHaveLength(1);
  expect(await world.dead(ID)).toEqual([]);
});

it("gives one slot to just one of a call and a chat arriving together", async () => {
  const world = await written(confirm("book_visit", VISIT));
  const calendar = world.runtime.phones?.lineOf(ID)?.calendar;
  if (calendar === undefined) throw new Error("Missing calendar");
  await world.say("Una limpieza mañana a las diez");
  const original = calendar.book.bind(calendar);
  const together = Promise.withResolvers<void>();
  const arrivals: string[] = [];
  vi.spyOn(calendar, "book").mockImplementation(async (tenantId, visit, key) => {
    arrivals.push(visit.startsAt);
    if (arrivals.length === 2) together.resolve();
    await together.promise;
    return original(tenantId, visit, key);
  });
  await Promise.all([
    world.say("sí"),
    world.call(ID, { lines: book({ when: "mañana a las diez", service: VISIT.service, mayText: false }) }),
  ]);
  expect(arrivals).toEqual([STARTS, STARTS]);
  const visits = await calendar.findBookings(world.tenant(ID), { phone: LAURA });
  expect(visits).toHaveLength(1);
  await world.pass(16_000);
  expect(world.telegram.sent.filter(({ text }) => text.startsWith("Nueva visita"))).toHaveLength(1);
  expect(await world.dead(ID)).toEqual([]);
});

it("keeps the visits of two customers and two businesses separate during lookup and cancellation", async () => {
  const contact = { email: "laura@example.test", phone: LAURA };
  const other = example(ID);
  if (other.visits === undefined) throw new Error("Missing visits");
  const world = await written(
    [...confirm("check_visit", contact), ...confirm("cancel_visit", { ...contact, startsAt: STARTS })],
    { [ID]: example(ID), second: { ...other, line: { ...other.line, number: "+16045550151" }, visits: { ...other.visits, calendar: { google: "second@group.calendar.test" } } } },
  );
  const calendar = world.runtime.phones?.lineOf(ID)?.calendar;
  const second = world.runtime.phones?.lineOf("second")?.calendar;
  if (calendar === undefined || second === undefined) throw new Error("Missing calendars");
  const tenant = world.tenant(ID);
  const another = world.tenant("second");
  const visit = { service: VISIT.service, customerName: VISIT.name, customerPhone: contact.phone, customerEmail: contact.email, startsAt: STARTS, endsAt: "2026-07-21T19:00:00.000Z" };
  const mine = await calendar.book(tenant, visit, "first");
  const theirs = await calendar.book(tenant, { ...visit, customerName: "Sam", customerPhone: "+16045550143", customerEmail: "sam@example.test", startsAt: "2026-07-22T17:00:00.000Z", endsAt: "2026-07-22T19:00:00.000Z" }, "second");
  const elsewhere = await second.book(another, visit, "first");
  await world.say("¿Cuándo es mi cita?");
  const answer = world.model.requests.at(-1)?.messages.at(-1);
  if (answer?.role !== "tool") throw new Error("Missing lookup result");
  expect(JSON.parse(answer.results[0]!.content)).toMatchObject({ found: true, visits: [{ code: mine.id }] });
  await world.say("Cancela la visita de mañana");
  await world.say("sí");
  expect(await calendar.findBookings(tenant, contact)).toMatchObject([{ id: mine.id, status: "cancelled" }]);
  expect(await calendar.findBookings(tenant, { email: "sam@example.test" })).toEqual([theirs]);
  expect(await second.findBookings(another, contact)).toEqual([elsewhere]);
});

it("includes the requested time and a way to reply when a chat leaves a visit request", async () => {
  const visitFor = "el martes por la tarde";
  const world = await written(confirm("take_message", { about: "Quiere cotizar la limpieza de una oficina", visitFor }));
  await world.say("Quiero cotizar la limpieza de una oficina el martes por la tarde");
  expect(world.telegram.sent.at(-1)?.text).toContain(visitFor);
  expect(world.telegram.sent.at(-1)?.text).toContain("(604) 555-0142");
  expect(await world.runtime.phones?.lineOf(ID)?.calendar?.findBookings(world.tenant(ID), { phone: LAURA })).toEqual([]);
});
