import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { readBusinessFile, type WrittenBusiness } from "../src/phone/business-file.ts";
import { businessIds, inspectBusiness, readBusinesses } from "../src/phone/folder.ts";
import { blueprintOf } from "../src/phone/line.ts";
import { keysFrom, missingKeys, neededKeys } from "../src/phone/keys.ts";

const EXAMPLES = join(import.meta.dirname, "../../../examples/phones/businesses");
const example = (id: string): WrittenBusiness => JSON.parse(readFileSync(join(EXAMPLES, id, "business.json"), "utf8")) as WrittenBusiness;
const small = example("pinturas-olmo");
const whole = example("limpieza-arce");
const problemsOf = (value: unknown): string[] => {
  const read = readBusinessFile(typeof value === "string" ? value : JSON.stringify(value));
  return "problems" in read ? read.problems : [];
};
const businessOf = (value: unknown) => {
  const read = readBusinessFile(JSON.stringify(value));
  if ("problems" in read) throw new Error(read.problems.join("\n"));
  return read.business;
};

describe("the file of a business", () => {
  it.each(["limpieza-arce", "pinturas-olmo", "techos-cumbre"])("the example %s is right", (id) => {
    expect(problemsOf(example(id))).toEqual([]);
  });

  it("leaves off what is not written, and fills in the rest", () => {
    const { limit, visits, texts, sheet, crm, weeklySummary, line, team, notices } = businessOf(small);
    expect([limit, visits, texts, sheet, crm, weeklySummary, team.onDuty]).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, undefined]);
    expect(line).toMatchObject({ platform: "retell", maxMinutesPerCall: 10, maxCallsPerHour: 10, blocked: [] });
    expect(notices.of).toBe("every_call");
    expect(team.hours[6]).toEqual([{ from: "09:00", to: "13:00" }]);
    expect(team.closedDays).toEqual(["*-12-25", "*-01-01"]);
  });

  it("can answer with its own words, which say that it is not a person", () => {
    expect(businessOf({ ...small, greets: { es: "Hola, soy el asistente virtual." } }).greets).toEqual({ es: "Hola, soy el asistente virtual." });
    for (const es of ["Hola, habla María.", "Hola, soy María, la asistente.", "Hola, soy tu guía."]) {
      expect(problemsOf({ ...small, greets: { es } })).toEqual(["greets.es: it has to say that it is an AI, or a virtual assistant"]);
    }
    const { es, en } = blueprintOf(businessOf({ ...small, greets: { es: "Hola, soy el asistente virtual." } })).greeting;
    // The recording is always said, and the other language keeps the usual words.
    expect(es).toMatch(/^Hola, soy el asistente virtual\. Esta llamada se graba\. ¿En qué te ayudo\?/);
    expect(es).not.toContain(small.name);
    expect(en).toContain(`thank you for calling ${small.name}`);
  });

  it("says a service in a language with the words of the other when it has only one", () => {
    const { visits } = businessOf({ ...whole, visits: { calendar: { google: "x" }, services: [{ name: "Techo", minutes: 60, es: "una revisión del techo" }, { name: "Gutter", minutes: 60 }] } });
    expect(visits?.services).toMatchObject([{ es: "una revisión del techo", en: "una revisión del techo" }, { es: "Gutter", en: "Gutter" }]);
  });

  it.each([
    ["a comma that is left over", '{ "name": "Olmo", }', "It is not valid JSON"],
    ["a word written wrong", { ...small, team: { ...small.team, phon: "x" } }, "team.phon: there is no such thing"],
    ["something missing", { ...small, timeZone: undefined }, "timeZone: it is missing"],
    ["a phone without its country", { ...small, team: { ...small.team, phone: "604 555 0119" } }, 'team.phone: write it with its country, as "+16045550142"'],
    ["hours that are not", { ...small, team: { ...small.team, hours: { "lun-vie": "8 a 5" } } }, 'team.hours: "8 a 5" is not a time'],
    ["a zone that is not", { ...small, timeZone: "Vancouver" }, "timeZone: it is not a time zone"],
    ["nobody to tell", { ...small, notices: {} }, "notices: write at least one"],
    ["passing the call to itself", { ...small, team: { ...small.team, phone: small.line.number } }, "team.phone: it is the number that the assistant answers"],
    ["passing the calls of the limit to itself", { ...small, limit: { minutesPerMonth: 10, whenReached: { callsGoTo: small.line.number } } }, "limit.whenReached.callsGoTo: it is the number that the assistant answers"],
    ["a limit that nobody can apply", { ...small, line: { ...small.line, platform: "vapi" }, limit: { minutesPerMonth: 10, whenReached: { callsGoTo: "+16045550101" } } }, "limit.whenReached: only Retell"],
    ["a limit without a number", { ...small, line: {}, limit: { minutesPerMonth: 10, whenReached: { callsGoTo: "+16045550101" } } }, "line.number: it is needed"],
    ["a reminder without a calendar", { ...small, texts: { by: { sms: "+16045550151" }, reminder: {} } }, "texts: a reminder and a review need visits"],
    ["texts that are none", { ...small, texts: { by: { sms: "+16045550151" } } }, "texts: write at least one"],
    ["WhatsApp without its template", { ...small, texts: { by: { whatsapp: {} }, missedCall: true } }, "texts.by.whatsapp.missedCall: WhatsApp needs the template"],
    ["a review that is not on https", { ...whole, texts: { ...whole.texts, review: { link: "http://g.page/x" } } }, "texts.review.link"],
    ["Cal.com without its event type", { ...whole, visits: { ...whole.visits, calendar: "cal" } }, "visits.services[1].eventTypeId: Cal.com needs it"],
    ["two services that only change in an accent", { ...whole, visits: { calendar: { google: "x" }, services: [{ name: "Baño", minutes: 60 }, { name: "Bano", minutes: 10 }] } }, "visits.services: two services have the same name"],
    ["two services with the same name", { ...whole, visits: { calendar: { google: "x" }, services: [{ name: "Techo", minutes: 60 }, { name: "techo", minutes: 90 }] } }, "visits.services: two services have the same name"],
    ["a chat that is a name", { ...small, notices: { telegram: { chatId: "@olmo" } } }, "notices.telegram.chatId: it is a number"],
  ])("says what is wrong with %s", (_, file, problem) => {
    expect(problemsOf(file).join("\n")).toContain(problem);
  });

  it("says everything at once, and once", () => {
    const problems = problemsOf({ ...small, name: "", languages: ["fr"], isRecorded: "yes" });
    expect(problems.length).toBeGreaterThanOrEqual(3);
    expect(new Set(problems).size).toBe(problems.length);
  });
});

describe("its keys", () => {
  it("are only the ones of what is on, each with what asks for it", () => {
    expect(neededKeys(businessOf(small))).toEqual([{ name: "RETELL_API_KEY", for: "line" }, { name: "TELEGRAM_BOT_TOKEN", for: "notices.telegram" }]);
    expect(neededKeys(businessOf(whole)).map(({ name }) => name)).toEqual(["RETELL_API_KEY", "TELEGRAM_BOT_TOKEN", "RESEND_API_KEY", "google.json", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"]);
  });

  it("can be shared by all, and the one of the business counts first", () => {
    const keys = keysFrom({ RETELL_API_KEY: "own", TELEGRAM_BOT_TOKEN: " " }, { RETELL_API_KEY: "shared", TELEGRAM_BOT_TOKEN: "shared bot", HOME: "/root" });
    expect(keys).toEqual({ RETELL_API_KEY: "own", TELEGRAM_BOT_TOKEN: "shared bot" });
    expect(missingKeys(businessOf(small), keys)).toEqual([]);
  });
});

describe("the folder of the businesses", () => {
  async function folder(files: Record<string, string>) {
    const path = await mkdtemp(join(tmpdir(), "phones-"));
    onTestFinished(() => rm(path, { recursive: true, force: true }));
    for (const [name, text] of Object.entries(files)) {
      await mkdir(join(path, name, ".."), { recursive: true });
      await writeFile(join(path, name), text);
    }
    return path;
  }
  const olmo = JSON.stringify(small);
  const keys = "RETELL_API_KEY=key_1\nTELEGRAM_BOT_TOKEN='1:abc' # the bot\n";

  it("gives each business with its keys, in order, and passes over what is not one", async () => {
    const path = await folder({ "b-olmo/business.json": JSON.stringify({ ...small, line: { number: "+16045550161" } }), "b-olmo/.env": keys, "a-olmo/business.json": olmo, "a-olmo/.env": keys, "a-olmo/google.json": "{}", "notes/readme.txt": "x", "Not An Id/business.json": olmo });
    expect(await businessIds(path)).toEqual(["a-olmo", "b-olmo"]);
    const [first, second] = await readBusinesses(path);
    expect(first).toMatchObject({ id: "a-olmo", keys: { RETELL_API_KEY: "key_1", TELEGRAM_BOT_TOKEN: "1:abc", "google.json": "{}" } });
    expect(second?.keys).not.toHaveProperty(["google.json"]);
  });

  it("takes the shared keys of the folder, and first the ones of the business", async () => {
    const path = await folder({ ".env": "RETELL_API_KEY=of_all\nTELEGRAM_BOT_TOKEN=2:all", "google.json": "{}", "olmo/business.json": olmo, "olmo/.env": "TELEGRAM_BOT_TOKEN=1:own" });
    const [business] = await readBusinesses(path);
    expect(business?.keys).toEqual({ RETELL_API_KEY: "of_all", TELEGRAM_BOT_TOKEN: "1:own", "google.json": "{}" });
  });

  it("does not start with a business that cannot answer, and says why without its keys", async () => {
    await expect(readBusinesses(await folder({ "olmo/business.json": olmo, "olmo/.env": "TELEGRAM_BOT_TOKEN=1:secret" }))).rejects.toThrow(/olmo cannot answer yet.*RETELL_API_KEY \(for line\)$/);
    await expect(readBusinesses(await folder({ "olmo/business.json": "{" }))).rejects.toThrow("The file of olmo has something wrong");
    await expect(readBusinesses(await folder({ "a1/business.json": olmo, "a1/.env": keys, "a2/business.json": olmo, "a2/.env": keys }))).rejects.toThrow("the same line.number");
    await expect(readBusinesses("/nowhere/at/all")).rejects.toThrow("BUSINESSES_DIR");
  });

  it("is inspected without stopping, also when there is nothing", async () => {
    const path = await folder({ "olmo/business.json": olmo });
    expect(await inspectBusiness(path, "olmo")).toMatchObject({ business: { id: "olmo", keys: {} } });
    expect(await inspectBusiness(path, "arce")).toMatchObject({ problems: [expect.stringContaining("There is no") as string] });
    expect(await inspectBusiness(path, "../olmo")).toMatchObject({ problems: [expect.stringContaining("cannot be the name of a business") as string] });
  });
});
