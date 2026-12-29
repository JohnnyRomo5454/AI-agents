/**
 * A month of activity, made by sending messages through the server like a customer and a team would, with a clock
 * that writes them in the past. So every screen tells the same story: nothing is inserted by hand.
 */
import type { TenantId } from "@ai-agents/contracts";
import { samples } from "@ai-agents/document-reader/testing";
import { closeConversation, decideByStaff, receive, replyAsStaff, takeOver, type Assembly } from "@ai-agents/server";
import type { PostgresJobWorker } from "@ai-agents/storage";
import type { DemoClock } from "./clock.ts";

export interface Seeding {
  assembly: Assembly;
  worker: PostgresJobWorker;
  documentWorker: PostgresJobWorker | undefined;
  clock: DemoClock;
  now: Date;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The same numbers every time: the demo looks the same in every video. */
export function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

type Channel = "web" | "whatsapp" | "telegram";
/** What the team does with it afterwards. */
type After = "nothing" | "attend" | "solve" | "approve" | "reject";

interface Script {
  say: string[];
  after?: After;
  /** Who it must be, when the story needs it. */
  person?: Person;
}

interface Person {
  name: string;
  phone: string;
  email: string;
}

const person = (name: string, number: number): Person => ({
  name,
  phone: `512-555-01${String(number).padStart(2, "0")}`,
  email: `${name.split(" ")[0]?.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "") ?? "someone"}@example.test`,
});

const PEOPLE: Person[] = [
  "Alicia Moreno", "Ben Carter", "Carla Jiménez", "Daniel Ortiz", "Elena Brooks", "Farid Haddad", "Grace Liu", "Hugo Peralta", "Irene Novak", "Jamal Reed",
  "Karen Solís", "Luis Andrade", "Mónica Vidal", "Noah Kim", "Olivia Grant", "Pablo Nieto", "Quinn Harper", "Rosa Delgado", "Samuel Osei", "Teresa Lund",
  "Uriel Campos", "Valeria Ríos", "Wendy Park", "Ximena Duarte", "Yusuf Demir", "Zoe Bennett",
].map((name, index) => person(name, 20 + index));

const LAURA: Person = { name: "Laura Gómez", phone: "512-555-0142", email: "laura@example.test" };

type Weighted = [weight: number, script: (who: Person) => Script];

const BRIGHT_HOME_SCRIPTS: Weighted[] = [
  [6, () => ({ say: ["How much is a deep cleaning for a 2 bedroom apartment?", "Thanks, bye"] })],
  [5, () => ({ say: ["What time do you open on Saturdays?"] })],
  [4, () => ({ say: ["Are the products safe for my dog?"] })],
  [4, () => ({ say: ["How long is the warranty on repairs?"] })],
  [4, () => ({ say: ["How much is oven cleaning?", "Can I pay in cash?"] })],
  [3, () => ({ say: ["How much is the travel fee to Lakeside?"] })],
  [3, () => ({ say: ["What is the fee for a late cancellation?"] })],
  [3, () => ({ say: ["How much is a deep cleaning?", "3 bedrooms"] })],
  [4, () => ({ say: ["¿Cuánto vale el servicio BH204?"] })],
  [4, () => ({ say: ["¿Qué horario tienen los sábados?", "¿y los domingos?"] })],
  [3, () => ({ say: ["¿Aceptan efectivo?"] })],
  [3, () => ({ say: ["¿Cuánto cuesta una limpieza profunda?", "3 dormitorios"] })],
  [3, () => ({ say: ["¿Hasta cuándo puedo cancelar gratis?", "Gracias"] })],
  [4, (who) => ({ say: ["I want a quote for a deep cleaning on Friday", `I'm ${who.name}, ${who.phone}`, "yes"] })],
  [2, (who) => ({ say: [`Quiero contratar una limpieza profunda. Soy ${who.name}, ${who.email}`, "sí"] })],
  [2, () => ({ say: ["When is my visit JOB-1042?", "laura@example.test"], person: LAURA })],
  [2, () => ({ say: ["Do you clean swimming pools?"] })],
  [1, () => ({ say: ["Can you install solar panels?"] })],
  [1, () => ({ say: ["¿Tienen descuento para estudiantes?"] })],
  [1, () => ({ say: ["¿Reparan lavadoras?"] })],
  [2, () => ({ say: ["The bathroom was not cleaned well", "Can I talk to a real person?"], after: "solve" })],
  [1, () => ({ say: ["This is the third time that you are late, I am furious"], after: "solve" })],
  [1, () => ({ say: ["Mejor quiero hablar con una persona"], after: "solve" })],
  [2, (who) => ({ say: [`Can you send me a written quote for a move-out cleaning to ${who.email}?`], after: "approve" })],
  [1, (who) => ({ say: [`¿Me envían una cotización por escrito de una limpieza profunda a ${who.email}?`], after: "reject" })],
];

const DENTAL_SCRIPTS: Weighted[] = [
  [5, () => ({ say: ["How much is a dental cleaning?"] })],
  [4, () => ({ say: ["Are you open on Saturdays?", "Thanks, bye"] })],
  [3, () => ({ say: ["Do you accept Bluewave insurance?"] })],
  [3, () => ({ say: ["What is the fee for a late cancellation?"] })],
  [3, () => ({ say: ["¿Cuánto cuesta un blanqueamiento?"] })],
  [2, () => ({ say: ["¿Qué horario tienen los sábados?"] })],
  [2, () => ({ say: ["Do you offer braces for children?"] })],
  [1, () => ({ say: ["¿Hacen implantes dentales?"] })],
  [2, () => ({ say: ["Can I talk to a real person?"], after: "solve" })],
  [1, () => ({ say: ["My filling hurts and there is some swelling"], after: "solve" })],
  [1, (who) => ({ say: [`Can you send me a written quote for whitening for two to ${who.email}?`], after: "approve" })],
];

interface Planned {
  at: number;
  channel: Channel;
  person: Person;
  script: Script;
}

function pick<Item>(items: readonly Item[], random: () => number): Item {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error("Nothing to pick from");
  return item;
}

function plan(scripts: Weighted[], perDay: [weekday: number, weekend: number], now: Date, random: () => number): Planned[] {
  const weighted = scripts.flatMap(([weight, script]) => Array<Weighted[1]>(weight).fill(script));
  const planned: Planned[] = [];
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let ago = 29; ago >= 0; ago--) {
    const day = midnight - ago * DAY;
    const isWeekend = [0, 6].includes(new Date(day).getUTCDay());
    const count = Math.max(1, Math.round((isWeekend ? perDay[1] : perDay[0]) * (0.6 + random() * 0.8)));
    for (let index = 0; index < count; index++) {
      // Between 8 in the morning and 8 at night of a town six hours behind.
      let at = day + 14 * HOUR + Math.floor(random() * 12 * HOUR);
      if (at > now.getTime() - 2 * HOUR) at = now.getTime() - 2 * HOUR - Math.floor(random() * 4 * HOUR);
      const who = pick(PEOPLE, random);
      const picked = pick(weighted, random);
      // Each one happens at least once: by chance alone, a rare one was missing on some days of the week.
      const script = (scripts[planned.length]?.[1] ?? picked)(who);
      const channel = pick<Channel>(["web", "web", "web", "web", "whatsapp", "whatsapp", "whatsapp", "telegram"], random);
      planned.push({ at, channel, person: script.person ?? who, script });
    }
  }
  return planned.sort((a, b) => a.at - b.at);
}

const customerOf = (channel: Channel, who: Person, key: string) => {
  const digits = `1${who.phone.replace(/\D/g, "")}`;
  if (channel === "whatsapp") return { channelUserId: digits, name: who.name, phone: who.phone };
  if (channel === "telegram") return { channelUserId: `${digits.slice(-7)}42`, name: who.name };
  // A visitor of the site is anonymous until they say who they are.
  return { channelUserId: `visitor-${key}` };
};

async function converse({ assembly, worker, clock }: Seeding, tenantId: TenantId, { channel, person: who, script }: Planned, key: string, random: () => number): Promise<string> {
  const { runtime } = assembly;
  const customer = customerOf(channel, who, key);
  let conversationId = "";
  for (const [turn, text] of script.say.entries()) {
    clock.advance(30_000 + Math.floor(random() * 90_000));
    const received = await receive(runtime, {
      tenantId,
      agentId: "support",
      channel,
      ...(channel === "web" ? {} : { connectionId: `${channel}-support` }),
      message: { externalId: `${key}-${turn}`, customer, text, sentAt: clock.now().toISOString() },
    });
    conversationId = received.conversationId;
    clock.advance(runtime.settings.debounceMs);
    await worker.runDue();
  }
  return conversationId;
}

const pendingOf = (seeding: Seeding, tenantId: TenantId, conversationId: string) =>
  seeding.assembly.runtime.storage.forTenant(tenantId, async (store) => (await store.conversations.get(conversationId))?.pendingApproval);

/** What a person of the team does later with what the assistant left to them. */
async function follow(seeding: Seeding, tenantId: TenantId, conversationId: string, after: After, spanish: boolean, actors: readonly string[], random: () => number): Promise<void> {
  const { assembly, worker, clock } = seeding;
  const { runtime } = assembly;
  if (after === "nothing") return;
  clock.advance(4 * MINUTE + Math.floor(random() * 40 * MINUTE));
  const actor = pick(actors, random);
  if (after === "approve" || after === "reject") {
    const pending = await pendingOf(seeding, tenantId, conversationId);
    if (pending?.by !== "staff") return;
    await decideByStaff(runtime, tenantId, conversationId, pending.id, after === "approve");
  } else {
    await takeOver(runtime, tenantId, conversationId, actor);
    const text = spanish
      ? "Hola, soy del equipo. Ya revisé tu caso y lo dejamos resuelto. ¡Gracias por avisar!"
      : "Hi, this is the team. I looked into it and it is sorted out. Thank you for telling us!";
    await replyAsStaff(runtime, tenantId, conversationId, text, `${conversationId}-staff`, actor);
    if (after === "solve") {
      clock.advance(10 * MINUTE);
      await closeConversation(runtime, tenantId, conversationId);
    }
  }
  await worker.runDue();
}

async function chats(seeding: Seeding, tenantId: TenantId, planned: Planned[], actors: readonly string[], random: () => number): Promise<void> {
  for (const [index, one] of planned.entries()) {
    seeding.clock.set(new Date(one.at));
    const conversationId = await converse(seeding, tenantId, one, `${tenantId}-${index}`, random);
    await follow(seeding, tenantId, conversationId, one.script.after ?? "nothing", /[¿¡]|quiero/i.test(one.script.say[0] ?? ""), actors, random);
  }
}

/** What is happening right now, so the panel opens with something to do. */
async function lastHours(seeding: Seeding, tenantId: TenantId, attendant: string, stories: { minutesAgo: number; channel: Channel; person: Person; script: Script }[], random: () => number): Promise<void> {
  for (const [index, { minutesAgo, channel, person: who, script }] of stories.entries()) {
    seeding.clock.set(new Date(seeding.now.getTime() - minutesAgo * MINUTE));
    const conversationId = await converse(seeding, tenantId, { at: 0, channel, person: who, script }, `${tenantId}-now-${index}`, random);
    if (script.after === "attend") await follow(seeding, tenantId, conversationId, "attend", false, [attendant], () => 0);
  }
}

interface CallStory {
  language: "en" | "es";
  result: "answered" | "booked" | "message" | "handed_off" | "emergency";
  summary: string;
  nextSteps: string[];
  lines: [speaker: "caller" | "agent", text: string][];
  actions: { after: number; tool: string; input: Record<string, unknown> }[];
}

const CALLS: CallStory[] = [
  {
    language: "en",
    result: "answered",
    summary: "Asked for the opening hours on Saturdays.",
    nextSteps: [],
    lines: [
      ["agent", "Thank you for calling Bright Home. I'm an AI assistant. How can I help you?"],
      ["caller", "What time do you open on Saturdays?"],
      ["agent", "On Saturdays we are open from 9:00 AM to 2:00 PM."],
      ["caller", "Great, thank you."],
    ],
    actions: [{ after: 1, tool: "search_knowledge", input: { question: "opening hours on Saturdays" } }],
  },
  {
    language: "en",
    result: "booked",
    summary: "Booked a deep cleaning for Thursday at 10:00.",
    nextSteps: ["Confirm the address before the visit."],
    lines: [
      ["agent", "Thank you for calling Bright Home. I'm an AI assistant. How can I help you?"],
      ["caller", "I'd like to book a deep cleaning this week."],
      ["agent", "I have Thursday at 10:00 or Friday at 2:00 PM. Which one suits you?"],
      ["caller", "Thursday at ten, please."],
      ["agent", "So that is a deep cleaning on Thursday at 10:00. Shall I book it?"],
      ["caller", "Yes."],
      ["agent", "Done. Your code is JOB-1051."],
    ],
    actions: [
      { after: 1, tool: "find_slots", input: { service: "deep cleaning" } },
      { after: 5, tool: "book_visit", input: { day: "Thursday", time: "10:00", service: "deep cleaning" } },
    ],
  },
  {
    language: "es",
    result: "message",
    summary: "Pide que le devuelvan la llamada sobre una factura.",
    nextSteps: ["Llamar al cliente sobre su factura."],
    lines: [
      ["agent", "Gracias por llamar a Bright Home. Soy un asistente de IA. ¿En qué le ayudo?"],
      ["caller", "Tengo una duda con mi factura, quiero que me llamen."],
      ["agent", "Claro. Dejo su recado al equipo para que le devuelvan la llamada."],
      ["caller", "Gracias."],
    ],
    actions: [{ after: 1, tool: "create_lead", input: { message: "Quiere que le llamen por una factura" } }],
  },
  {
    language: "en",
    result: "handed_off",
    summary: "Unhappy with a visit and asked for a person.",
    nextSteps: ["Call back about the last visit."],
    lines: [
      ["agent", "Thank you for calling Bright Home. I'm an AI assistant. How can I help you?"],
      ["caller", "Your team left early yesterday. I want to talk to a person."],
      ["agent", "I'm sorry about that. I'm passing you to a person of the team."],
    ],
    actions: [{ after: 1, tool: "request_human", input: { reason: "upset_customer" } }],
  },
  {
    language: "en",
    result: "emergency",
    summary: "Water leak under the sink. Transferred to the on-call technician.",
    nextSteps: ["Check that the on-call technician reached the caller."],
    lines: [
      ["agent", "Thank you for calling Bright Home. I'm an AI assistant. How can I help you?"],
      ["caller", "There is water coming out under my sink and it will not stop!"],
      ["agent", "Close the main water valve if you can do it safely. I'm transferring you to the on-call technician now."],
    ],
    actions: [{ after: 1, tool: "transfer_call", input: { to: "on-call technician" } }],
  },
];

async function phoneCalls(seeding: Seeding, tenantId: TenantId, random: () => number): Promise<void> {
  const { assembly, clock, now } = seeding;
  const { storage } = assembly.runtime;
  for (let index = 0; index < 18; index++) {
    // Mostly everyday calls, and now and then an emergency.
    const story = CALLS[[0, 1, 2, 1, 0, 3, 0, 1, 4][index % 9] ?? 0];
    if (story === undefined) continue;
    const startedAt = now.getTime() - (17 - index) * 1.6 * DAY - 3 * HOUR - Math.floor(random() * 5 * HOUR);
    const at = (seconds: number): string => new Date(startedAt + seconds * 1000).toISOString();
    const callId = `call-${index + 1}`;
    clock.set(new Date(startedAt));
    await storage.calls.open(tenantId, { callId, agentId: "support", from: pick(PEOPLE, random).phone, to: "512-555-0100", language: story.language, startedAt: at(0) });
    const transcript = story.lines.map(([speaker, text], line) => ({ speaker, text, atSeconds: 2 + line * 7 }));
    for (const [turn, { after, tool, input }] of story.actions.entries()) {
      const toolCallId = `${callId}-${turn}`;
      const second = 2 + after * 7 + 2;
      await storage.calls.begin(tenantId, callId, { toolCallId, tool, input, at: at(second), turn: turn + 1 });
      await storage.calls.finish(tenantId, callId, toolCallId, { report: { status: tool === "request_human" ? "handed_off" : "done", tool, text: "", messages: [] }, at: at(second + 1) });
    }
    const seconds = 4 + story.lines.length * 7;
    clock.set(new Date(startedAt + seconds * 1000));
    await storage.calls.end(tenantId, callId, { at: at(seconds), endedBy: "caller", durationSeconds: seconds, transcript }, story.language);
    await storage.calls.saveReport(tenantId, callId, { result: story.result, reason: story.summary, summary: story.summary, done: story.actions.map(({ tool }) => tool), nextSteps: story.nextSteps, warnings: [] });
    // Speech has a price too: an invented one, by the second.
    await storage.forTenant(tenantId, (store) => store.costs.add({ kind: "voice", provider: "agent", model: "support", costUsd: Number((seconds * 0.0011).toFixed(4)), at: at(seconds) }));
  }
}

/** Some of the invented papers of the document reader, arriving along the month and reviewed like a team would. */
async function papers(seeding: Seeding, tenantId: TenantId, reviewer: string, random: () => number): Promise<void> {
  const { assembly, documentWorker, clock, now } = seeding;
  const documents = assembly.runtime.documents;
  if (documents === undefined || documentWorker === undefined) return;
  const chosen = samples().slice(0, 24);
  for (const [index, sample] of chosen.entries()) {
    const ago = ((chosen.length - index) * 24 * DAY) / chosen.length + random() * HOUR;
    clock.set(new Date(now.getTime() - ago));
    const { document } = await documents.reader.receive(tenantId, { files: sample.files });
    await documentWorker.runDue();
    // The older ones were already looked at. The last ones wait.
    if (index > chosen.length - 9) continue;
    const read = await assembly.runtime.storage.documents.get(tenantId, document.id);
    if (read?.document.status !== "needs_review") continue;
    const revision = read.document.revision ?? 0;
    clock.advance(2 * HOUR);
    if (random() < 0.7) await documents.review.approve(tenantId, document.id, { by: reviewer, revision, anyway: true });
    else if (random() < 0.5) await documents.review.reject(tenantId, document.id, { by: reviewer, note: "Sent twice by the supplier" });
    await documentWorker.runDue();
  }
}

export async function brightHomeHistory(seeding: Seeding, tenantId: TenantId, team: { attendant: string; others: string[] }): Promise<void> {
  const random = seeded(7);
  await chats(seeding, tenantId, plan(BRIGHT_HOME_SCRIPTS, [5, 2], seeding.now, random), team.others, random);
  await papers(seeding, tenantId, team.attendant, random);
  await phoneCalls(seeding, tenantId, random);
  const [first, second, third, fourth, fifth, sixth] = PEOPLE;
  if (first === undefined || second === undefined || third === undefined || fourth === undefined || fifth === undefined || sixth === undefined) return;
  await lastHours(
    seeding,
    tenantId,
    team.attendant,
    [
      { minutesAgo: 95, channel: "web", person: first, script: { say: ["Do you clean swimming pools?"] } },
      { minutesAgo: 70, channel: "whatsapp", person: second, script: { say: [`Can you send me a written quote for weekly office cleaning to ${second.email}?`] } },
      { minutesAgo: 48, channel: "whatsapp", person: third, script: { say: ["The bathroom was not cleaned well", "Can I talk to a real person?"], after: "attend" } },
      { minutesAgo: 31, channel: "telegram", person: fourth, script: { say: ["¿Me envían una cotización por escrito de una limpieza de mudanza a " + fourth.email + "?"] } },
      { minutesAgo: 16, channel: "web", person: fifth, script: { say: ["Can I talk to a real person?"] } },
      { minutesAgo: 7, channel: "whatsapp", person: sixth, script: { say: ["This is the third time that you are late, I am furious"] } },
    ],
    random,
  );
}

export async function dentalHistory(seeding: Seeding, tenantId: TenantId, team: { attendant: string; others: string[] }): Promise<void> {
  const random = seeded(11);
  await chats(seeding, tenantId, plan(DENTAL_SCRIPTS, [2, 1], seeding.now, random), team.others, random);
  const who = PEOPLE[9];
  if (who === undefined) return;
  await lastHours(seeding, tenantId, team.attendant, [{ minutesAgo: 22, channel: "whatsapp", person: who, script: { say: ["Can I talk to a real person?"] } }], random);
}
