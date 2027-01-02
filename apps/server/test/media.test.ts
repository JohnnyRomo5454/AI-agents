/** Voice messages and pictures of WhatsApp: read once, and then they are words like any others. */
import { AppError, type ModelRequest } from "@ai-agents/contracts";
import { MockModel } from "@ai-agents/models";
import { describe, expect, it } from "vitest";
import { connectChannel, whisperListener, type Listener } from "../src/index.ts";
import { createPhoneWorld, example, LAURA } from "./phone-world.ts";
import { createWorld } from "./world.ts";

const PHONE = "15125550142";
const OVEN = "How much is the oven cleaning?";
const voice = (id: string) => ({ type: "audio", audio: { id, mime_type: "audio/ogg; codecs=opus", voice: true } });
const photo = (id: string, caption?: string) => ({ type: "image", image: { id, mime_type: "image/jpeg", ...(caption === undefined ? {} : { caption }) } });

/** Hears what the bytes say, which is how the tests write a voice. */
function ears(hear: (said: string) => string = (said) => said) {
  const heard: string[] = [];
  const listen: Listener = async ({ bytes }) => {
    const said = Buffer.from(bytes).toString();
    heard.push(said);
    return hear(said);
  };
  return { heard, listen };
}

async function open(more: Parameters<typeof createWorld>[2] = {}) {
  const world = await createWorld({}, undefined, more);
  const { whatsapp } = await world.providers();
  let count = 0;
  const arrive = async (...extras: (Record<string, unknown> | string)[]) => {
    await whatsapp(world.whatsapp.webhook(extras.map((extra) => ({ id: `wamid.${++count}`, from: PHONE, at: new Date(world.clock.now().getTime() + count), ...(typeof extra === "string" ? { text: extra } : { extra }) }))));
  };
  const keep = (id: string, said: string, mediaType = "audio/ogg; codecs=opus") => world.whatsapp.files.set(id, { bytes: Buffer.from(said), mediaType });
  const downloads = () => world.whatsapp.urls.filter((url) => url.includes("lookaside")).length;
  const texts = async () => {
    const [conversation] = await world.conversations();
    return (await world.messagesOf(conversation?.id ?? "")).map(({ author, text, attachment }) => ({ author, text, attachment }));
  };
  const said = (request: ModelRequest | undefined) => request?.messages.flatMap((message) => (message.role === "user" ? message.parts : [])).map((part) => (part.type === "text" ? part.text : part.type)).join("\n");
  return { ...world, arrive, keep, downloads, texts, said };
}

describe("a voice message", () => {
  it("is answered as if it had been written, and the team reads its words", async () => {
    const { listen } = ears();
    const world = await open({ listen });
    world.keep("1", OVEN);
    await world.arrive(voice("1"));
    await world.run();

    expect(world.whatsapp.sent).toHaveLength(1);
    expect(world.whatsapp.sent[0]?.text).toContain("$");
    expect(world.said(world.model.requests.at(-1))).toContain(OVEN);
    expect((await world.texts())[0]).toEqual({ author: "customer", text: OVEN, attachment: undefined });
  });

  it("is heard once, although the delivery and the job come again", async () => {
    const { heard, listen } = ears();
    const world = await open({ listen });
    world.keep("1", OVEN);
    const delivery = world.whatsapp.webhook([{ id: "wamid.A", from: PHONE, at: world.clock.now(), extra: voice("1") }]);
    const { whatsapp } = await world.providers();
    await whatsapp(delivery);
    await whatsapp(delivery);
    await world.run();
    await whatsapp(delivery);
    await world.run();
    expect(heard).toEqual([OVEN]);
    expect(world.whatsapp.sent).toHaveLength(1);
  });

  it("keeps its place between what was written before and after", async () => {
    const { listen } = ears();
    const world = await open({ listen });
    world.keep("1", "the one of the kitchen");
    await world.arrive("I have a question", voice("1"), OVEN);
    await world.run();
    expect(world.said(world.model.requests.at(-1))).toContain(`I have a question\nthe one of the kitchen\n${OVEN}`);
    expect(world.whatsapp.sent).toHaveLength(1);
  });

  it.each([
    ["nobody speaks in it", () => ""],
    ["the transcriber is down", () => { throw new AppError("unavailable", "The transcriber did not answer"); }],
  ])("when %s, asks once to write it, and the next one is heard", async (_, fails) => {
    let broken = true;
    const { listen } = ears((said) => (broken ? fails() : said));
    const world = await open({ listen });
    world.keep("1", OVEN);
    await world.arrive(voice("1"));
    await world.run();
    expect(world.whatsapp.sent.map(({ text }) => text)).toEqual(["Sorry, I could not hear your voice message well. Could you write it to me?"]);
    expect(world.model.requests).toEqual([]);

    broken = false;
    await world.arrive(voice("1"));
    await world.run();
    expect(world.whatsapp.sent).toHaveLength(2);
    expect(world.whatsapp.sent[1]?.text).toContain("$");
  });

  it("that the channel does not give is not a failure of the conversation", async () => {
    const { heard, listen } = ears();
    const world = await open({ listen });
    await world.arrive(voice("404"), OVEN);
    await world.run();
    expect(heard).toEqual([]);
    expect(world.whatsapp.sent[0]?.text).toContain("$");
    expect(world.lines.join("\n")).not.toContain(world.whatsapp.accessToken);
  });

  it("is written down for the person who attends, and the agent stays silent", async () => {
    const { listen } = ears();
    const world = await open({ listen });
    await world.arrive(OVEN);
    await world.run();
    const [conversation] = await world.conversations();
    const staff = await world.staff();
    await staff.post(`/v1/conversations/${conversation?.id}/take`);
    world.keep("1", "I am outside, the bell does not work");
    await world.arrive(voice("1"));
    await world.run();
    expect((await world.texts()).at(-1)).toEqual({ author: "customer", text: "I am outside, the bell does not work", attachment: undefined });
    expect(world.whatsapp.sent).toHaveLength(1);
  });

  it("is not even asked for in a server that cannot hear", async () => {
    const world = await open();
    world.keep("1", OVEN);
    await world.arrive(voice("1"));
    await world.run();
    expect(world.downloads()).toBe(0);
    expect(world.whatsapp.sent.map(({ text }) => text)).toEqual(["Sorry, I cannot read audio messages yet. Could you write it to me?"]);
  });

  it("that arrives while another one is being heard is answered too", async () => {
    let world: Awaited<ReturnType<typeof open>> | undefined = undefined;
    let first = true;
    const { heard, listen } = ears();
    const slow: Listener = async (media, language, signal) => {
      if (first) {
        first = false;
        await world?.arrive(voice("2"));
      }
      return listen(media, language, signal);
    };
    world = await open({ listen: slow });
    world.keep("1", "Hello");
    world.keep("2", OVEN);
    await world.arrive(voice("1"));
    await world.run();
    await world.run();
    expect(heard).toEqual(["Hello", OVEN]);
    expect(world.whatsapp.sent.at(-1)?.text).toContain("$");
  });
});

describe("a picture", () => {
  const eyes = (text: string) => MockModel.script(Array.from({ length: 5 }, () => ({ text })));

  it("is described for the agent, with its caption, and it is paid", async () => {
    const world = await open({ sees: eyes("An oven with grease on its glass.") });
    world.keep("9", "jpeg", "image/jpeg");
    await world.arrive(photo("9", OVEN));
    await world.run();
    expect(world.said(world.model.requests.at(-1))).toContain(`${OVEN}\n[The customer sent a picture. What is seen in it: An oven with grease on its glass.]`);
    expect(world.whatsapp.sent[0]?.text).toContain("$");
    const before = await world.runtime.storage.forTenant(world.tenantId, (store) => store.costs.totalSince("2026-07-20T00:00:00.000Z"));
    expect(before).toBeGreaterThan(0);
  });

  it("alone is enough to get an answer", async () => {
    const world = await open({ sees: eyes("A kitchen.") });
    world.keep("9", "jpeg", "image/jpeg");
    await world.arrive(photo("9"));
    await world.run();
    expect(world.whatsapp.sent).toHaveLength(1);
    expect(world.whatsapp.sent[0]?.text).not.toContain("could not");
  });

  it("costs nothing while a person attends", async () => {
    const sees = eyes("A kitchen.");
    const world = await open({ sees });
    await world.arrive(OVEN);
    await world.run();
    const [conversation] = await world.conversations();
    await (await world.staff()).post(`/v1/conversations/${conversation?.id}/take`);
    world.keep("9", "jpeg", "image/jpeg");
    await world.arrive(photo("9"));
    await world.run();
    expect(world.downloads()).toBe(0);
    expect((await world.texts()).at(-1)).toMatchObject({ text: "", attachment: "image" });
  });

  it.each(["image/gif", "image/svg+xml", "text/html"])("of a kind that the models do not take (%s) is not sent to them", async (kind) => {
    const sees = eyes("A cat");
    const world = await open({ sees });
    world.keep("9", "GIF89a", kind);
    await world.arrive(photo("9"));
    await world.run();
    expect(world.whatsapp.sent.map(({ text }) => text)).toEqual(["Sorry, I could not see your picture well. Could you write it to me?"]);
  });
});

describe("booking with the voice", () => {
  const ID = "limpieza-arce";
  const VISIT = { service: "Limpieza estándar", startsAt: "2026-07-21T17:00:00.000Z", name: "Laura Gómez", phone: LAURA, address: "450 Main Street" };

  it("a spoken yes confirms the question that they read, and nothing before it", async () => {
    const { listen } = ears();
    const model = MockModel.script([{ calls: [{ name: "book_visit", input: VISIT }] }, { text: "Listo, quedó agendada." }]);
    const world = await createPhoneWorld({ model, businesses: { [ID]: example(ID) }, listen });
    const { whatsapp: fake } = world;
    const { path } = await connectChannel(world.runtime, { channel: "whatsapp", tenantId: ID, agentId: "chat", phoneNumberId: fake.phoneNumberId, appSecret: fake.appSecret, verifyToken: fake.verifyToken, accessToken: fake.accessToken });
    let count = 0;
    const speak = async (said: string) => {
      const id = String(++count);
      fake.files.set(id, { bytes: Buffer.from(said), mediaType: "audio/ogg" });
      await world.deliverTo(path, fake.webhook([{ id: `wamid.${id}`, from: "16045550142", at: world.clock.now(), extra: voice(id) }]));
      world.clock.advance(world.runtime.settings.debounceMs);
      await world.worker.runDue();
      world.clock.advance(1000);
      await world.worker.runDue();
    };
    const booked = async () => world.runtime.phones?.lineOf(ID)?.calendar?.findBookings(world.tenant(ID), { phone: LAURA });

    await speak("Quiero una limpieza estándar mañana a las diez");
    expect(fake.sent.at(-1)?.buttons).toHaveLength(2);
    expect(await booked()).toEqual([]);
    await speak("Sí.");
    expect(fake.sent.at(-1)?.text).toContain("agendada");
    expect(await booked()).toHaveLength(1);
  });
});

describe("the transcriber of this machine", () => {
  const signal = new AbortController().signal;
  const media = { bytes: Buffer.from("OggS"), mediaType: "audio/ogg" };
  const answering = (body: unknown, status = 200): { listen: Listener; asked: FormData[] } => {
    const asked: FormData[] = [];
    return { asked, listen: whisperListener("http://ears:8080/inference", async (_, init) => (asked.push(init?.body as FormData), new Response(typeof body === "string" ? body : JSON.stringify(body), { status }))) };
  };

  it("joins the pieces as they come, also when one is cut in the middle of a word", async () => {
    const { listen, asked } = answering({ text: "", segments: [{ text: " ¿Cu", no_speech_prob: 0.03 }, { text: "ál prefieres?", no_speech_prob: 0 }, { text: " A las ocho.", no_speech_prob: 0.1 }] });
    expect(await listen(media, "es", signal)).toBe("¿Cuál prefieres? A las ocho.");
    expect(asked[0]?.get("response_format")).toBe("verbose_json");
  });

  it.each([
    ["what it makes up when nobody speaks", [{ text: " Gracias por ver el video.", no_speech_prob: 0.94 }], ""],
    ["a noise", [{ text: " [BLANK_AUDIO]", no_speech_prob: 0.1 }], ""],
    ["music before the voice", [{ text: " (música) Hola", no_speech_prob: 0.1 }], "Hola"],
  ])("leaves out %s", async (_, segments, said) => {
    expect(await answering({ text: "", segments }).listen(media, "es", signal)).toBe(said);
  });

  it("hears a short one in the language of the conversation, and asks again when it hears another one", async () => {
    const short = answering({ text: "Sí.", language: "spanish" });
    await short.listen(media, "es", signal);
    expect(short.asked.map((form) => form.get("language"))).toEqual(["es"]);

    const long = { ...media, bytes: Buffer.alloc(20_000) };
    const english = answering({ text: "Hi, my sink is leaking.", language: "english" });
    await english.listen(long, "es", signal);
    expect(english.asked.map((form) => form.get("language"))).toEqual(["auto"]);

    const galician = answering({ text: "para seis, aí é a seis", language: "galician" });
    await galician.listen(long, "es", signal);
    expect(galician.asked.map((form) => form.get("language"))).toEqual(["auto", "es"]);
  });

  it("fails in a way that can be told, never with what it answered", async () => {
    await expect(answering("secret words", 500).listen(media, "es", signal)).rejects.toThrow("The transcriber failed (HTTP 500)");
    await expect(answering("<html>").listen(media, "es", signal)).rejects.toThrow("cannot be read");
  });
});
