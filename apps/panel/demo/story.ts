/*
 * One day of one business, end to end: a customer asks on the website, calls to book, the invoice of a supplier
 * arrives, a person approves it, and the panel shows all of it. Everything goes through the doors that the real
 * things use: the chat, the voice gateway and the API of the panel. The model and the caller are fakes.
 */
import type { TenantId } from "@ai-agents/contracts";
import { samples } from "@ai-agents/document-reader/testing";
import { BRIGHT_HOME, brightHomeReceptionist } from "@ai-agents/receptionist/bright-home";
import { openPhone } from "@ai-agents/receptionist/demo";
import { createApp, widgetKey } from "@ai-agents/server";
import { openBrightHome } from "@ai-agents/support/testing";
import { emailOf, PASSWORD, SITE, type World } from "./world.ts";

const TENANT = "bright-home" as TenantId;
/** Invented, and the same in the chat and on the phone. */
const LAURA = { name: "Laura Gomez", phone: "+15125550142", spoken: "Five one two, five five five, zero one four two.", address: "12 Oak Street." };

export interface Day {
  answer: { text: string; source: string };
  booked: { service: string; customerName: string; startsAt: string };
  invoice: { fileName: string; before: string; after: string; warnings: string[] };
  panel: { conversations: number; calls: number; documents: number; spentUsd: number };
}

interface Listed {
  items: { id: string; fileName: string }[];
}

/** `today` is the day of the story. Without it, the real one. */
export async function playDay(world: World, print: (line: string) => void, today?: Date): Promise<Day> {
  const { runtime } = world.assembly;
  const app = createApp(runtime);
  if (today !== undefined) world.clock.set(today);
  const worker = world.assembly.createWorker();
  const documentWorker = world.assembly.createDocumentWorker();

  const send = async <Body>(path: string, headers: Record<string, string>, body?: unknown): Promise<Body> => {
    const response = await app.request(path, body === undefined ? { headers } : { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`${path} answered ${String(response.status)}: ${await response.text()}`);
    return (await response.json()) as Body;
  };

  print("Bright Home is an invented company. The model, the phone line and the caller are fakes: nothing leaves this machine.\n");

  print("1. Laura asks on the website");
  const { token } = await send<{ token: string }>("/v1/widget/session", { origin: SITE }, { key: widgetKey(TENANT, "demo") });
  const visitor = { authorization: `Bearer ${token}`, origin: SITE };
  const question = "How much is a deep cleaning?";
  print(`   Laura : ${question}`);
  await send("/v1/widget/messages", visitor, { id: "m1", text: question });
  await worker.runDue();
  // The answer waits a moment, in case another message follows.
  world.clock.set(runtime.clock.now());
  world.clock.advance(runtime.settings.debounceMs);
  await worker.runDue();
  if (today === undefined) world.clock.follow();
  const chat = await send<{ messages: { author: string; text: string; citations?: { title: string }[] }[] }>("/v1/widget/conversation", visitor);
  const reply = chat.messages.findLast(({ author }) => author === "agent");
  const source = reply?.citations?.[0]?.title;
  if (reply === undefined || source === undefined) throw new Error("The chat got no answer with its source");
  print(`   Agent : ${reply.text.replaceAll("\n", " ")}`);
  print(`   → From the document "${source}"\n`);

  print("2. Laura calls to book");
  const knowledge = await openBrightHome();
  let booked: Day["booked"];
  try {
    // The calls are kept in the database of the server, where the panel reads them, under its assistant.
    const kept = { store: runtime.storage.calls, blueprint: { ...brightHomeReceptionist, id: "support", tenantId: TENANT, version: 1 } };
    const phone = await openPhone({ knowledge: knowledge.knowledge, now: runtime.clock.now().toISOString(), gateway: kept });
    const steps = ["I need a deep cleaning.", "Next week.", "The first one.", `${LAURA.name}.`, LAURA.spoken, LAURA.address, "Yes.", "No, that's all."].map((say) => ({ say }));
    for await (const moment of phone.play({ callId: "day-call", from: LAURA.phone, steps })) {
      if (moment.type === "caller" || moment.type === "agent") print(`   ${moment.type === "caller" ? "Laura " : "Agent "}: ${moment.text}`);
    }
    await phone.gateway.idle();
    const [booking] = await phone.calendar.findBookings(BRIGHT_HOME, { phone: LAURA.phone });
    if (booking === undefined) throw new Error("The call booked nothing");
    booked = { service: booking.service, customerName: booking.customerName, startsAt: booking.startsAt };
    print(`   → In the calendar: ${booked.service} for ${booked.customerName}, ${booked.startsAt}\n`);
  } finally {
    await knowledge.close();
  }

  print("3. The invoice of a supplier arrives");
  const owner = emailOf(TENANT, { id: "demo-owner", name: "", role: "owner" });
  const login = await app.request("/v1/panel/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ business: TENANT, email: owner, password: PASSWORD }) });
  const { csrfToken } = (await login.json()) as { csrfToken: string };
  const staff = { cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "", "x-csrf-token": csrfToken };
  const sample = samples().find(({ name }) => name === "invoice-wrong-total");
  if (sample === undefined) throw new Error("The sample invoice is gone");
  await send("/v1/documents", staff, { files: sample.files.map(({ name, content }) => ({ name, content: Buffer.from(content).toString("base64") })) });
  await documentWorker?.runDue();
  const [received] = (await send<Listed>("/v1/documents", staff)).items;
  if (received === undefined) throw new Error("The invoice did not arrive");
  const read = await send<{ revision: number; status: string; failedRules: { message: string }[] }>(`/v1/documents/${received.id}`, staff);
  const warnings = read.failedRules.map(({ message }) => message);
  print(`   ${received.fileName}: read, and now ${read.status}`);
  for (const warning of warnings) print(`   ! ${warning}`);

  print("\n4. The owner looks at it and approves it");
  const approved = await send<{ status: string }>(`/v1/documents/${received.id}/approve`, staff, { revision: read.revision, anyway: true, note: "Agreed with the supplier" });
  await documentWorker?.runDue();
  print(`   → ${approved.status}\n`);

  print("5. What the panel shows");
  const conversations = (await send<{ items: unknown[] }>("/v1/panel/conversations", staff)).items.length;
  const calls = (await send<{ items: unknown[] }>("/v1/panel/calls", staff)).items.length;
  const documents = (await send<Listed>("/v1/documents", staff)).items.length;
  const { totalUsd } = await send<{ totalUsd: number }>("/v1/panel/costs", staff);
  print(`   Conversations: ${String(conversations)}. Calls: ${String(calls)}. Documents: ${String(documents)}. Spent with the model: $${totalUsd.toFixed(4)}`);

  return {
    answer: { text: reply.text, source },
    booked,
    invoice: { fileName: received.fileName, before: read.status, after: approved.status, warnings },
    panel: { conversations, calls, documents, spentUsd: totalUsd },
  };
}
