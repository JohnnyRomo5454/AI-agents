/** The small commands: `voices`, `chats`, `notice` and `usage`. */
import { parseEnv } from "node:util";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { TenantId } from "@ai-agents/contracts";
import { exchange } from "@ai-agents/connectors";
import { createLogger, randomIds, toAppError } from "@ai-agents/core";
import { openPostgres, PostgresStorage } from "@ai-agents/storage";
import { z } from "zod";
import { inspectBusiness, KEYS_FILE, type BusinessFolder } from "../folder.ts";
import { keysFrom, missingKeys, type KeyName, type Keys } from "../keys.ts";
import { destinationKey } from "../after-call.ts";
import { teamOf } from "../line.ts";
import { RetellApi } from "../retell-api.ts";
import { monthOf } from "../when.ts";
import { toMessage } from "../words.ts";
import { asking, using, type Context } from "./context.ts";
import { whereIs } from "./help.ts";
import { problemIn } from "./problems.ts";

/** The business, or what is wrong, already said. */
export async function businessOf(context: Context, id: string): Promise<BusinessFolder | undefined> {
  const inspected = await inspectBusiness(context.folder, id);
  if ("business" in inspected) return inspected.business;
  for (const problem of inspected.problems) context.print(`  - ${problemIn(context, problem)}`);
  return undefined;
}

/** One key, of a business or of the ones that all share. */
async function keyFor(context: Context, name: KeyName, id: string | undefined): Promise<string | undefined> {
  const { folder, print, say } = context;
  const read = async (path: string) => (existsSync(path) ? parseEnv(await readFile(path, "utf8")) : {});
  const keys: Keys = keysFrom(id === undefined ? {} : await read(join(folder, id, KEYS_FILE)), await read(join(folder, KEYS_FILE)));
  if (keys[name] === undefined) print(say(`Falta ${name}. ${whereIs(name, context)}`, `${name} is missing. ${whereIs(name, context)}`));
  return keys[name];
}

export async function voices(context: Context, id: string | undefined): Promise<number> {
  const { print, say } = context;
  const apiKey = await keyFor(context, "RETELL_API_KEY", id);
  if (apiKey === undefined) return 1;
  const all = await new RetellApi({ apiKey, ...asking(context) }).voices();
  for (const { voice_id, voice_name, gender = "", accent = "", provider, preview_audio_url } of all) print(`${voice_id.padEnd(28)} ${[voice_name, gender, accent, provider].filter(Boolean).join(", ")}${preview_audio_url === undefined ? "" : `\n${" ".repeat(29)}${preview_audio_url}`}`);
  print(say(`\nCopia el primer dato de la que te guste en line.voiceId. Pruébala antes en el idioma de tus clientes: no todas hablan bien español.`, `\nCopy the first word of the one that you like to line.voiceId. Try it first in the language of your customers: not all of them speak good Spanish.`));
  return 0;
}

const updates = z.object({
  ok: z.literal(true),
  result: z.array(z.looseObject({ message: z.object({ chat: z.object({ id: z.number(), title: z.string().optional(), first_name: z.string().optional() }) }).optional(), my_chat_member: z.object({ chat: z.object({ id: z.number(), title: z.string().optional(), first_name: z.string().optional() }) }).optional() })),
});

export async function chats(context: Context, id: string | undefined): Promise<number> {
  const { print, say } = context;
  const token = await keyFor(context, "TELEGRAM_BOT_TOKEN", id);
  if (token === undefined) return 1;
  const { status, body } = await exchange({ url: `https://api.telegram.org/bot${token}/getUpdates` }, asking(context));
  const read = updates.safeParse(body);
  if (!read.success) {
    print(say(`Telegram no dio los mensajes del bot (HTTP ${status}). Mira la llave, y que el bot no se use en otro sitio.`, `Telegram did not give the messages of the bot (HTTP ${status}). Look at the key, and that the bot is not used somewhere else.`));
    return 1;
  }
  const found = new Map(read.data.result.flatMap(({ message, my_chat_member: member }) => (message ?? member === undefined ? (message === undefined ? [] : [[message.chat.id, message.chat] as const]) : [[member.chat.id, member.chat] as const])));
  if (found.size === 0) {
    print(say("Nadie le ha escrito al bot en el último día. Ábrelo en Telegram, toca Iniciar, y repite esto. En un grupo: agrégalo y escribe algo.", "Nobody wrote to the bot in the last day. Open it in Telegram, press Start, and do this again. In a group: add it, and write something."));
    return 1;
  }
  for (const [chat, { title, first_name }] of found) print(`${String(chat).padEnd(16)} ${title ?? first_name ?? ""}`);
  print(say("\nCopia el número en notices.telegram.chatId, entre comillas.", "\nCopy the number to notices.telegram.chatId, inside quotes."));
  return 0;
}

export async function notice(context: Context, id: string): Promise<number> {
  const { print, say, now } = context;
  const business = await businessOf(context, id);
  if (business === undefined) return 1;
  // Only what the notices need: the calendar, the texts and the line are not used to send one.
  const missing = missingKeys(business.file, business.keys).filter(({ for: what }) => what.startsWith("notices."));
  if (missing.length > 0) {
    print(say(`Faltan llaves: ${missing.map(({ name }) => name).join(", ")}`, `Keys are missing: ${missing.map(({ name }) => name).join(", ")}`));
    return 1;
  }
  const { language } = business.file.team;
  const trial =
    language === "es"
      ? { title: "Aviso de prueba", who: "Tu asistente telefónico", what: "Si lees esto, los avisos de las llamadas llegarán aquí.", next: "Nada." }
      : { title: "Test notice", who: "Your phone assistant", what: "If you read this, the notices of the calls will arrive here.", next: "Nothing." };
  const { fetch } = using(context);
  const team = teamOf(business.file, business.keys, {
    clock: { now },
    ...(fetch === undefined ? {} : { fetch: { telegram: fetch, email: fetch, whatsapp: fetch } }),
    ...(context.wait === undefined ? {} : { wait: context.wait }),
  });
  let failed = 0;
  for (const destination of team) {
    const to = destinationKey(destination);
    try {
      await destination.messenger.send({ ...toMessage(trial, language, business.file.name), to: destination.to, idempotencyKey: `trial:${id}:${to}:${now().getTime()}` });
      print(`  [${say("enviado", "sent")}] ${to}`);
    } catch (error) {
      failed++;
      print(`  [${say("falló", "failed")}] ${to}: ${toAppError(error).message}`);
    }
  }
  print(failed === 0 ? say("\nMira que haya llegado a cada uno.", "\nSee that it arrived to each of them.") : "");
  return failed === 0 ? 0 : 1;
}

export async function usage(context: Context, id: string): Promise<number> {
  const { print, say, env, now } = context;
  const business = await businessOf(context, id);
  if (business === undefined) return 1;
  const { DATABASE_URL: url } = env;
  if (url === undefined || url === "") {
    print(say("Falta DATABASE_URL: las llamadas están en la base de datos del servidor. Hazlo allí.", "DATABASE_URL is missing: the calls are in the database of the server. Do it there."));
    return 1;
  }
  const logger = createLogger({ level: "error", secrets: [url] });
  const db = await openPostgres({ url, logger, max: 1 });
  try {
    const { limit, timeZone } = business.file;
    const month = monthOf(now(), timeZone);
    const storage = new PostgresStorage({ db, clock: { now }, ids: randomIds, logger, catalog: { tools: [] } });
    const { used, passesTo } = await storage.forServer(id as TenantId, async (_, { phone }) => ({ used: await phone.usage(month.from.toISOString(), month.to.toISOString()), passesTo: await phone.passesTo() }));
    const minutes = Math.round(used.seconds / 60);
    const usd = used.costUsd + ((used.seconds - used.pricedSeconds) / 60) * (limit?.usdPerMinute ?? 0.13);
    print(say(`${business.file.name}, ${month.name}: ${used.calls} llamadas, ${minutes} minutos, unos US$${usd.toFixed(2)}.`, `${business.file.name}, ${month.name}: ${used.calls} calls, ${minutes} minutes, about US$${usd.toFixed(2)}.`));
    if (limit !== undefined) print(say(`Límite: ${limit.minutesPerMonth} minutos.`, `Limit: ${limit.minutesPerMonth} minutes.`));
    if (passesTo !== null) print(say(`Ahora sus llamadas van directo a ${passesTo}.`, `Its calls go straight to ${passesTo} now.`));
    return 0;
  } finally {
    await db.close();
  }
}
