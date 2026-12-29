/** `check`: what is wrong or missing, and whether each account answers. It only looks: nothing is created or sent. */
import { AppError } from "@ai-agents/contracts";
import { exchange, readServiceAccount } from "@ai-agents/connectors";
import { toAppError } from "@ai-agents/core";
import { z } from "zod";
import type { BusinessFile } from "../business-file.ts";
import { inspectBusiness, type BusinessFolder } from "../folder.ts";
import { GOOGLE_FILE, keyOf, missingKeys } from "../keys.ts";
import { RetellApi } from "../retell-api.ts";
import { addressOf, asking, type Context } from "./context.ts";
import { whereIs } from "./help.ts";
import { withLine } from "./here.ts";
import { problemIn } from "./problems.ts";

export type State = "good" | "bad" | "careful" | "unknown";
export interface Finding {
  state: State;
  what: string;
  detail: string;
}

const INVENTED: readonly (readonly [RegExp, string])[] = [
  [/^\+1\d{3}55501\d{2}$/, "phone"],
  [/\.test\b/, "address"],
  [/REPLACE_WITH/, "mark"],
  [/demo-sheet-of/, "sheet"],
  [/^10000000\d$/, "chat"],
];

/** What is still of the example, by its place in the file. */
export function leftFromExample(value: unknown, path = ""): string[] {
  if (typeof value === "string") return INVENTED.some(([pattern]) => pattern.test(value)) ? [path] : [];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, one]) => leftFromExample(one, path === "" ? key : Array.isArray(value) ? `${path}[${Number(key) + 1}]` : `${path}.${key}`));
}

const because = (error: unknown): string => {
  const { code, message } = toAppError(error);
  return `${message} (${code})`;
};

async function ofRetell({ id, file, keys }: BusinessFolder, context: Context): Promise<Finding[]> {
  const { say } = context;
  const { number, voiceId } = file.line;
  const api = new RetellApi({ apiKey: keyOf(keys, "RETELL_API_KEY"), ...asking(context) });
  const voices = await api.voices();
  const voice = voices.find(({ voice_id }) => voice_id === voiceId);
  const found: Finding[] = [
    voice === undefined
      ? { state: "bad", what: "Retell", detail: say(`La llave funciona, pero line.voiceId no es una de sus voces. Míralas con: npm run phone -- voices ${id} --es`, `The key works, but line.voiceId is none of its voices. Look at them with: npm run phone -- voices ${id}`) }
      : { state: "good", what: "Retell", detail: say(`La llave funciona. La voz es ${voice.voice_name}.`, `The key works. The voice is ${voice.voice_name}.`) },
  ];
  if (number === undefined) return [...found, { state: "careful", what: say("Número", "Number"), detail: say("line.number está vacío: el asistente se crea, pero ningún teléfono lo llama.", "line.number is empty: the assistant is created, but no phone calls it.") }];
  try {
    const { inbound_agents: agents, inbound_fallback_enabled: isPassed } = await api.number(number);
    const isOn = (agents ?? []).length > 0;
    found.push({
      state: isPassed === true ? "careful" : isOn ? "good" : "careful",
      what: say("Número", "Number"),
      detail:
        isPassed === true
          ? say("Sus llamadas van directo a una persona, no al asistente. Pasa cuando se llegó al límite del mes.", "Its calls go straight to a person, not to the assistant. It happens when the limit of the month was reached.")
          : isOn
            ? say("Está en la cuenta y tiene un asistente.", "It is in the account and it has an assistant.")
            : say("Está en la cuenta, y todavía no tiene asistente. Lo pone: npm run phone -- create --es", "It is in the account, and it has no assistant yet. This puts it: npm run phone -- create"),
    });
  } catch (error) {
    const isMissing = error instanceof AppError && error.code === "not_found";
    found.push({ state: "bad", what: say("Número", "Number"), detail: isMissing ? say(`${number} no está en esa cuenta de Retell. Cómpralo o tráelo primero.`, `${number} is not in that account of Retell. Buy it or bring it first.`) : because(error) });
  }
  return found;
}

const telegramAnswer = z.object({ ok: z.boolean(), result: z.object({ username: z.string().optional(), title: z.string().optional(), first_name: z.string().optional() }).optional() });

async function ofTelegram({ id, file, keys }: BusinessFolder, context: Context): Promise<Finding[]> {
  const { say } = context;
  const what = "Telegram";
  const ask = async (method: string) => {
    const { status, body } = await exchange({ url: `https://api.telegram.org/bot${keyOf(keys, "TELEGRAM_BOT_TOKEN")}/${method}` }, asking(context));
    const read = telegramAnswer.safeParse(body);
    return { status, result: read.success && read.data.ok ? read.data.result : undefined };
  };
  const bot = await ask("getMe");
  if (bot.result === undefined) return [{ state: "bad", what, detail: say(`La llave del bot no funciona (HTTP ${bot.status}).`, `The key of the bot does not work (HTTP ${bot.status}).`) }];
  const chat = await ask(`getChat?chat_id=${encodeURIComponent(file.notices.telegram?.chatId ?? "")}`);
  const name = `@${bot.result.username ?? "?"}`;
  if (chat.result === undefined) return [{ state: "bad", what, detail: say(`El bot ${name} no puede escribir en ese chat. Abre el bot, toca Iniciar, y busca el número con: npm run phone -- chats ${id} --es`, `The bot ${name} cannot write in that chat. Open the bot, press Start, and find the number with: npm run phone -- chats ${id}`) }];
  return [{ state: "good", what, detail: say(`${name} puede escribirle a ${chat.result.title ?? chat.result.first_name ?? "?"}.`, `${name} can write to ${chat.result.title ?? chat.result.first_name ?? "?"}.`) }];
}

/** https://resend.com/docs/api-reference/errors: a key that can only send answers `restricted_api_key` to anything else. */
async function ofResend({ file, keys }: BusinessFolder, context: Context): Promise<Finding[]> {
  const { say } = context;
  const what = say("Correo", "Email");
  const { ok, body } = await exchange({ url: "https://api.resend.com/domains", headers: { authorization: `Bearer ${keyOf(keys, "RESEND_API_KEY")}` } }, asking(context));
  const domain = /@([^\s>]+)/.exec(file.notices.email?.from ?? "")?.[1] ?? "";
  if (ok) {
    const domains = z.object({ data: z.array(z.object({ name: z.string(), status: z.string() })) }).safeParse(body);
    const own = domains.success ? domains.data.data.find(({ name }) => domain === name || domain.endsWith(`.${name}`)) : undefined;
    if (own?.status === "verified") return [{ state: "good", what, detail: say(`La llave funciona, y ${own.name} está verificado.`, `The key works, and ${own.name} is verified.`) }];
    return [{ state: "bad", what, detail: say(`La llave funciona, pero ${domain} no está verificado en Resend: solo llegarían correos a ti.`, `The key works, but ${domain} is not verified in Resend: emails would only reach you.`) }];
  }
  const { name } = z.object({ name: z.string().default("") }).catch({ name: "" }).parse(body);
  if (name === "restricted_api_key") return [{ state: "unknown", what, detail: say("La llave funciona, y solo sirve para enviar. Si el dominio está listo se sabe enviando uno: npm run phone -- notice --es", "The key works, and it can only send. Whether the domain is ready is known by sending one: npm run phone -- notice") }];
  return [{ state: "bad", what, detail: say("Resend no acepta la llave.", "Resend does not take the key.") }];
}

async function ofTwilio({ file, keys }: BusinessFolder, context: Context, url: string | undefined): Promise<Finding[]> {
  const { say } = context;
  const what = say("Mensajes", "Texts");
  const { by } = file.texts ?? {};
  if (by === undefined || !("sms" in by)) return [];
  const sid = keyOf(keys, "TWILIO_ACCOUNT_SID");
  const headers = { authorization: `Basic ${Buffer.from(`${sid}:${keyOf(keys, "TWILIO_AUTH_TOKEN")}`).toString("base64")}` };
  const { ok, status, body } = await exchange({ url: `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/IncomingPhoneNumbers.json?PageSize=1000`, headers }, asking(context));
  if (!ok) return [{ state: "bad", what, detail: say(`Twilio no acepta las llaves (HTTP ${status}).`, `Twilio does not take the keys (HTTP ${status}).`) }];
  const found: Finding[] = [];
  if (by.sms.startsWith("+")) {
    const numbers = z.object({ incoming_phone_numbers: z.array(z.object({ phone_number: z.string(), sms_url: z.string().nullish(), capabilities: z.object({ sms: z.boolean() }).partial().optional() })) }).safeParse(body);
    const own = numbers.success ? numbers.data.incoming_phone_numbers.find(({ phone_number }) => phone_number === by.sms) : undefined;
    const wanted = url === undefined ? undefined : `${url}/v1/texts/`;
    if (own === undefined) found.push({ state: "bad", what, detail: say(`${by.sms} no está en esa cuenta de Twilio.`, `${by.sms} is not in that account of Twilio.`) });
    else if (own.capabilities?.sms === false) found.push({ state: "bad", what, detail: say(`${by.sms} no puede enviar mensajes.`, `${by.sms} cannot send texts.`) });
    else if (wanted !== undefined && own.sms_url?.startsWith(wanted) !== true) found.push({ state: "careful", what, detail: say(`El número está bien. Falta poner en Twilio, en "A message comes in": ${wanted}${"<id>"}`, `The number is right. In Twilio, "A message comes in" needs: ${wanted}${"<id>"}`) });
    else found.push({ state: "good", what, detail: say("Las llaves funcionan y el número está en la cuenta.", "The keys work and the number is in the account.") });
  } else found.push({ state: "good", what, detail: say("Las llaves funcionan.", "The keys work.") });
  if (file.team.phone.startsWith("+1")) found.push({ state: "careful", what, detail: say("Para escribir a teléfonos de Estados Unidos, el número tiene que estar registrado (A2P 10DLC). Sin eso no llegan.", "To write to phones of the United States, the number has to be registered (A2P 10DLC). Without it they do not arrive.") });
  return found;
}

/** Through the same pieces that answer the calls. */
async function ofGoogle(business: BusinessFolder, context: Context): Promise<Finding[]> {
  const { say } = context;
  const { file, keys } = business;
  const { visits, sheet } = file;
  if (visits === undefined && sheet === undefined) return [];
  let email = "";
  if (keys[GOOGLE_FILE] !== undefined) {
    try {
      email = readServiceAccount(keys[GOOGLE_FILE]).email;
    } catch (error) {
      return [{ state: "bad", what: "Google", detail: say(`${GOOGLE_FILE} no es el archivo de una cuenta de servicio. ${because(error)}`, `${GOOGLE_FILE} is not the file of a service account. ${because(error)}`) }];
    }
  }
  return withLine(business, context, async (line) => {
    const found: Finding[] = [];
    if (line.calendar !== undefined && visits !== undefined) {
      const what = say("Calendario", "Calendar");
      const now = context.now();
      const service = visits.services[0]?.name ?? "";
      try {
        const slots = await line.calendar.findSlots(line.tenantId, { service, from: now.toISOString(), to: new Date(now.getTime() + 14 * 24 * 60 * 60_000).toISOString() });
        found.push(
          slots.length === 0
            ? { state: "careful", what, detail: say(`Se puede leer, pero no hay ningún hueco para "${service}" en dos semanas. Mira visits.hours.`, `It can be read, but there is no free time for "${service}" in two weeks. Look at visits.hours.`) }
            : { state: "good", what, detail: say(`Se puede leer. Hay ${slots.length} horas libres para "${service}" en dos semanas.`, `It can be read. There are ${slots.length} free times for "${service}" in two weeks.`) },
        );
      } catch (error) {
        const share = visits.calendar === "cal" ? "" : say(` Comparte el calendario con ${email}, con permiso para hacer cambios en los eventos.`, ` Share the calendar with ${email}, with permission to make changes to events.`);
        found.push({ state: "bad", what, detail: `${because(error)}.${share}` });
      }
    }
    if (line.sheet !== undefined) {
      const what = say("Hoja", "Sheet");
      try {
        await line.sheet.header();
        found.push({ state: "good", what, detail: say(`Se puede leer, y tiene la pestaña "${sheet?.tab ?? ""}". Que se pueda escribir se sabe con la primera llamada.`, `It can be read, and it has the tab "${sheet?.tab ?? ""}". Whether it can be written is known with the first call.`) });
      } catch (error) {
        found.push({ state: "bad", what, detail: say(`${because(error)}. Comparte la hoja con ${email} como editor, y mira que la pestaña "${sheet?.tab ?? ""}" exista.`, `${because(error)}. Share the sheet with ${email} as an editor, and check that the tab "${sheet?.tab ?? ""}" exists.`) });
      }
    }
    return found;
  });
}

async function ofServer(context: Context, url: string | undefined): Promise<Finding> {
  const { say } = context;
  const what = say("Servidor", "Server");
  if (url === undefined) return { state: "careful", what, detail: say("Falta PUBLIC_URL, la dirección https de tu servidor. Se necesita para crear el asistente.", "PUBLIC_URL is missing, the https address of your server. It is needed to create the assistant.") };
  try {
    const { ok, status } = await exchange({ url: `${url}/health` }, asking(context));
    return ok ? { state: "good", what, detail: say(`${url} contesta.`, `${url} answers.`) } : { state: "bad", what, detail: say(`${url} contesta con un error (HTTP ${status}).`, `${url} answers with an error (HTTP ${status}).`) };
  } catch {
    return { state: "bad", what, detail: say(`${url} no contesta.`, `${url} does not answer.`) };
  }
}

const accountsOf = ({ line, notices, texts }: BusinessFile, business: BusinessFolder, context: Context, url: string | undefined): (() => Promise<Finding[]>)[] => {
  const { say } = context;
  return [
    ...(line.platform === "retell" ? [() => ofRetell(business, context)] : [async (): Promise<Finding[]> => [{ state: "unknown", what: "Vapi", detail: say("Con Vapi no se comprueba nada desde aquí.", "With Vapi nothing is checked from here.") }]]),
    ...(notices.telegram === undefined ? [] : [() => ofTelegram(business, context)]),
    ...(notices.email === undefined ? [] : [() => ofResend(business, context)]),
    ...(notices.whatsapp === undefined && !(texts !== undefined && "whatsapp" in texts.by)
      ? []
      : [async (): Promise<Finding[]> => [{ state: "unknown", what: "WhatsApp", detail: say("Si la plantilla está aprobada se sabe enviando un aviso: npm run phone -- notice --es", "Whether the template is approved is known by sending a notice: npm run phone -- notice") }]]),
    ...(texts !== undefined && "sms" in texts.by ? [() => ofTwilio(business, context, url)] : []),
    () => ofGoogle(business, context),
  ];
};

/** Everything that can be known without creating or sending anything. */
export async function findingsOf(context: Context, id: string, givenUrl?: string): Promise<{ business?: BusinessFolder; findings: Finding[] }> {
  const { folder, say } = context;
  const inspected = await inspectBusiness(folder, id);
  const file = say("Archivo", "File");
  if ("problems" in inspected) return { findings: inspected.problems.map((problem) => ({ state: "bad", what: file, detail: problemIn(context, problem) })) };
  const { business } = inspected;
  const left = leftFromExample(business.file);
  const missing = missingKeys(business.file, business.keys);
  const url = addressOf(context, givenUrl);
  const findings: Finding[] = [
    left.length === 0
      ? { state: "good", what: file, detail: say("Está bien escrito.", "It is well written.") }
      : { state: "bad", what: file, detail: say(`Todavía tiene datos del ejemplo: ${left.join(", ")}.`, `It still has data of the example: ${left.join(", ")}.`) },
    ...(Object.values(business.file.team.hours).some((ranges) => (ranges ?? []).length > 0)
      ? []
      : [{ state: "careful", what: file, detail: say("team.hours está vacío: nadie contestará cuando pidan una persona, a ninguna hora.", "team.hours is empty: nobody will answer when they ask for a person, at any hour.") } satisfies Finding]),
    ...missing.map(({ name, for: what }): Finding => ({ state: "bad", what: say("Llave", "Key"), detail: say(`Falta ${name}, para ${what}. ${whereIs(name, context)}`, `${name} is missing, for ${what}. ${whereIs(name, context)}`) })),
  ];
  // With a key left out, its account would say no, and that is already known.
  const lacks = (...names: string[]): boolean => missing.some(({ name }) => names.includes(name));
  findings.push(await ofServer(context, url));
  if (!lacks("RETELL_API_KEY", "TELEGRAM_BOT_TOKEN", "RESEND_API_KEY", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "CAL_API_KEY", GOOGLE_FILE)) {
    for (const ask of accountsOf(business.file, business, context, url)) {
      try {
        findings.push(...(await ask()));
      } catch (error) {
        findings.push({ state: "bad", what: say("Cuenta", "Account"), detail: because(error) });
      }
    }
  }
  return { business, findings };
}

export function show({ print, say }: Context, findings: readonly Finding[]): void {
  const marks: Record<State, string> = { good: say("bien", "good"), bad: say("falta", "missing"), careful: say("ojo", "careful"), unknown: "?" };
  for (const { state, what, detail } of findings) print(`  ${`[${marks[state]}]`.padEnd(10)} ${what}: ${detail}`);
}

export async function check(context: Context, id: string, url?: string): Promise<number> {
  const { print, say } = context;
  const { business, findings } = await findingsOf(context, id, url);
  print(`${business?.file.name ?? id}\n`);
  show(context, findings);
  const bad = findings.filter(({ state }) => state === "bad").length;
  print("");
  print(
    bad > 0
      ? say(`Falta arreglar ${bad} ${bad === 1 ? "cosa" : "cosas"}.`, `${bad} ${bad === 1 ? "thing" : "things"} to fix.`)
      : say(`Listo para crear el asistente: npm run phone -- create ${id} --es`, `Ready to create the assistant: npm run phone -- create ${id}`),
  );
  return bad > 0 ? 1 : 0;
}
