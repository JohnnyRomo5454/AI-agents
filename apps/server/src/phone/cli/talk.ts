/**
 * `talk`: the first real call, by the microphone, from any computer. The voice and the model are the ones of Retell;
 * what the assistant asks for is answered here, by the same code as a real call. There is no server to install and no
 * number to buy, and nothing is booked or sent to anybody: what would arrive is written on the screen.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { AppError, type RawRequest } from "@ai-agents/contracts";
import { createLogger, sleep, toAppError } from "@ai-agents/core";
import { RetellVoice } from "@ai-agents/voice";
import { z } from "zod";
import { voicePath } from "../../http/phone.ts";
import { businessIds, inspectBusiness, isBusinessId, KEYS_FILE, type BusinessFolder } from "../folder.ts";
import { RetellApi, type RetellVoiceInfo } from "../retell-api.ts";
import { openRehearsal, type Rehearsal } from "../rehearsal.ts";
import { addressOf, asking, using, type Context } from "./context.ts";
import { publish, type Exported } from "./create.ts";
import { whereIs } from "./help.ts";
import { copyExample } from "./new.ts";
import { problemIn } from "./problems.ts";
import { showWritten } from "./try.ts";

/** Apart from what `create` made: a trial never touches the assistant that answers a phone. */
const TRIAL_FILE = "trial.json";
const TRIAL = "trial";
/** With everything on: messages, visits, and what arrives days later. */
const EXAMPLE = "limpieza-arce";
const KEY = "RETELL_API_KEY";
const MAX_BYTES = 4_000_000;
/** Until the name of the new address is known everywhere. */
const ADDRESS_TRIES = 90;
const SPANISH = /mexic|spanish|español|latin|colombia|argentin|chile|peru/i;

const callSchema = z.object({ event: z.string().optional(), name: z.string().optional(), call: z.object({ call_id: z.string().min(1), transcript_object: z.array(z.object({ role: z.string(), content: z.string().optional() })).optional() }) });

/** In its own file, next to the explanation that is already there. */
async function keepKey(path: string, key: string): Promise<void> {
  const file = join(path, KEYS_FILE);
  const text = await readFile(file, "utf8").catch(() => "");
  const line = `${KEY}=${key}`;
  const next = new RegExp(`^${KEY}=.*$`, "m").test(text) ? text.replace(new RegExp(`^${KEY}=.*$`, "m"), () => line) : `${text}${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`;
  await writeFile(file, next, { mode: 0o600 });
}

/** The key that is there or the one that they paste, once it works. */
async function openAccount(context: Context, { path, keys }: BusinessFolder): Promise<{ key: string; voices: RetellVoiceInfo[] } | undefined> {
  const { print, say, askSecret } = context;
  const voicesOf = (key: string) => new RetellApi({ apiKey: key, ...asking(context) }).voices();
  const known = keys[KEY];
  if (known !== undefined) {
    const voices = await voicesOf(known).catch((error: unknown) => {
      if (toAppError(error).code === "unauthorized") return undefined;
      throw error;
    });
    if (voices !== undefined) return { key: known, voices };
    print(say("\nLa llave de Retell que estaba guardada ya no funciona.", "\nThe key of Retell that was kept does not work anymore."));
  }
  print(say(`\nHace falta la llave de tu cuenta de Retell. Crearla es gratis y trae US$10 para probar.\n${whereIs(KEY, context)}`, `\nThe key of your account of Retell is needed. It is free to create, and it brings US$10 to try with.\n${whereIs(KEY, context)}`));
  for (;;) {
    const key = (await askSecret?.(say("Pégala aquí (no se verá) y presiona Enter: ", "Paste it here (it will not be seen) and press Enter: ")))?.trim();
    if (key === undefined || key === "") return undefined;
    try {
      const voices = await voicesOf(key);
      await keepKey(path, key);
      print(say(`Funciona. La guardé en ${join(path, KEYS_FILE)}, en esta computadora.`, `It works. I kept it in ${join(path, KEYS_FILE)}, on this computer.`));
      return { key, voices };
    } catch (error) {
      if (toAppError(error).code !== "unauthorized") throw error;
      print(say("Retell no acepta esa llave. Cópiala otra vez, completa.", "Retell does not take that key. Copy it again, whole."));
    }
  }
}

/** The one of the file, or one that speaks as its first customers. */
function voiceFor({ file }: BusinessFolder, voices: readonly RetellVoiceInfo[]): RetellVoiceInfo | undefined {
  const own = voices.find(({ voice_id }) => voice_id === file.line.voiceId);
  return own ?? (file.languages[0] === "es" ? voices.find(({ accent = "" }) => SPANISH.test(accent)) : undefined) ?? voices[0];
}

/** Each call has a room of its own, with its time: what happens days later in one does not reach the next. */
function openRooms(context: Context, business: BusinessFolder, signingKey: string, first: Rehearsal) {
  const { print, say } = context;
  const open = (): Promise<Rehearsal> => openRehearsal(business, { now: context.now(), signingKey });
  const rooms = new Map<string, Promise<Rehearsal>>();
  let next: Promise<Rehearsal> = Promise.resolve(first);
  const ending = new Set<Promise<void>>();
  /** What Retell says again of a call that ended does not open another room. */
  const over = new Set<string>();

  const roomOf = (callId: string): Promise<Rehearsal> => {
    const known = rooms.get(callId);
    if (known !== undefined) return known;
    const room = next;
    rooms.set(callId, room);
    // Ready before it is needed: Retell does not wait long.
    next = open();
    return room;
  };
  const end = async (callId: string, room: Rehearsal, said: readonly { role: string; content?: string | undefined }[]): Promise<void> => {
    print(say("\nLo que se dijo:", "\nWhat was said:"));
    for (const { role, content = "" } of said) if (content.trim() !== "" && (role === "agent" || role === "user")) print(`  ${role === "agent" ? say("Asistente", "Assistant") : say("Cliente  ", "Caller   ")}  ${content.trim()}`);
    await room.finish();
    print(say("\nLo que habría llegado, y cuándo:", "\nWhat would have arrived, and when:"));
    showWritten(context, room.written, business.file.timeZone);
    print(say("\nPuedes hacer otra prueba. Para terminar: Ctrl+C.", "\nYou can try again. To finish: Ctrl+C."));
    rooms.delete(callId);
    await room.close();
  };

  return {
    /** What Retell delivers, already checked. */
    async take(raw: RawRequest, { event, name, call }: z.infer<typeof callSchema>): Promise<Response> {
      if (over.has(call.call_id)) return Response.json({});
      const room = await roomOf(call.call_id);
      room.clock.advance(Math.max(0, context.now().getTime() - room.clock.now().getTime()));
      if (event === "call_started") print(say("\n--- Una llamada", "\n--- A call"));
      const answer = await room.request(raw);
      if (name !== undefined) print(`  (${name}${answer.ok ? "" : `: HTTP ${answer.status}`})`);
      if (event === "call_ended" && answer.ok) {
        over.add(call.call_id);
        const done = end(call.call_id, room, call.transcript_object ?? []).catch((error: unknown) => print(toAppError(error).message));
        ending.add(done);
        void done.finally(() => ending.delete(done));
      }
      return answer;
    },
    async close(): Promise<void> {
      await Promise.all(ending);
      for (const room of [...rooms.values(), next]) await (await room).close();
    },
  };
}

/** What they can do about it. */
function told({ say }: Context, error: unknown): string {
  const { message } = toAppError(error);
  if (message !== "fetch failed") return message;
  return say("No hay conexión con Retell. Mira tu internet, o si una VPN o un antivirus la bloquea.", "There is no connection with Retell. Look at your internet, or whether a VPN or an antivirus blocks it.");
}

export async function talk(context: Context, id?: string, options: { url?: string; like?: string } = {}): Promise<number> {
  try {
    return await rehearse(context, id, options);
  } catch (error) {
    context.print(`\n${told(context, error)}`);
    return 1;
  }
}

async function rehearse(context: Context, id = TRIAL, { url: given, like = EXAMPLE }: { url?: string; like?: string }): Promise<number> {
  const { folder, print, say, ask, env } = context;
  if (isBusinessId(id) && id === TRIAL && !(await businessIds(folder)).includes(id)) await copyExample(context, id, like);
  const inspected = await inspectBusiness(folder, id);
  if ("problems" in inspected) {
    for (const problem of inspected.problems) print(`  - ${problemIn(context, problem)}`);
    return 1;
  }
  const { business } = inspected;
  const { file } = business;
  if (file.line.platform !== "retell") {
    print(say("Esta prueba es con Retell, y este negocio usa otra plataforma.", "This trial is with Retell, and this business uses another platform."));
    return 1;
  }
  print(say(`Vas a hablar por el micrófono con el asistente de ${file.name}. No se reserva ni se envía nada: lo que llegaría sale aquí.`, `You are going to talk through the microphone with the assistant of ${file.name}. Nothing is booked or sent: what would arrive is written here.`));

  const account = await openAccount(context, business);
  if (account === undefined) return 1;
  const { key, voices } = account;
  const voice = voiceFor(business, voices);
  if (voice === undefined) throw new AppError("not_found", "The account of Retell has no voices");
  print(say(`\nVoz: ${voice.voice_name}. Para cambiarla: npm run phone -- voices ${id} --es`, `\nVoice: ${voice.voice_name}. To change it: npm run phone -- voices ${id}`));

  // Of the file only what the trial needs: the number is answered by the real one.
  const { number: _, ...line } = file.line;
  const trial: BusinessFolder = { ...business, file: { ...file, line: { ...line, voiceId: voice.voice_id } } };
  const first = await openRehearsal(trial, { now: context.now(), signingKey: key });
  const rooms = openRooms(context, trial, key, first);
  const path = voicePath(first.line);
  // With the time of here: the one of a room goes on to the days after its call.
  const door = new RetellVoice({ apiKey: key, clock: { now: context.now } });
  const logger = createLogger({ level: "error", secrets: [key] });

  let isWarned = false;
  const answer = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/health") return Response.json({ status: "ok" });
    if (request.method !== "POST" || pathname !== path) return new Response(null, { status: 404 });
    const body = Buffer.from(await request.arrayBuffer());
    if (body.length > MAX_BYTES) return new Response(null, { status: 413 });
    const raw: RawRequest = { headers: Object.fromEntries(request.headers), body, query: {} };
    try {
      // Before anything is opened: anybody can find an address.
      await door.verify(raw);
      const read = callSchema.safeParse(JSON.parse(body.toString("utf8")));
      return read.success ? await rooms.take(raw, read.data) : new Response(null, { status: 400 });
    } catch (error) {
      const known = toAppError(error);
      if (known.code !== "unauthorized") {
        logger.error("A request of the call failed", { error: known });
        return new Response(null, { status: 500 });
      }
      if (request.headers.has("x-retell-signature") && !isWarned) {
        isWarned = true;
        print(say(`\nRetell firmó con otra llave, y no se le contestó. En Settings, API Keys, usa la que está marcada para los webhooks: va en ${join(business.path, KEYS_FILE)}.`, `\nRetell signed with another key, and it was not answered. In Settings, API Keys, use the one that is marked for the webhooks: it goes in ${join(business.path, KEYS_FILE)}.`));
      }
      return new Response(null, { status: 401 });
    }
  };

  const own = addressOf(context, given);
  let server: ServerType | undefined;
  let closeTunnel = (): void => undefined;
  try {
    const port = await new Promise<number>((resolve, reject) => {
      server = serve({ fetch: answer, hostname: "127.0.0.1", port: own === undefined ? 0 : Number(env.PORT ?? 3000) }, (info) => resolve(info.port));
      server.once("error", reject);
    });
    let url = own;
    if (url === undefined) {
      print(say("\nAbriendo una dirección para tu computadora...", "\nOpening an address for your computer..."));
      const tunnel = await context.openTunnel?.(port);
      if (tunnel === undefined) {
        print(
          say(
            "Falta un programa gratis de Cloudflare, cloudflared, que le da esa dirección. Instálalo, abre otra terminal y repite:\n  Windows: winget install --id Cloudflare.cloudflared\n  Mac:     brew install cloudflared\n  Linux:   https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/",
            "A free program of Cloudflare is missing, cloudflared, which gives that address. Install it, open another terminal and do this again:\n  Windows: winget install --id Cloudflare.cloudflared\n  Mac:     brew install cloudflared\n  Linux:   https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/",
          ),
        );
        return 1;
      }
      url = tunnel.url;
      closeTunnel = tunnel.close;
    }
    if (!(await answers(context, url))) {
      print(say(`${url} no llega a esta computadora. Repite el comando: da otra dirección.`, `${url} does not reach this computer. Do the command again: it gives another address.`));
      return 1;
    }

    const exported = first.line.exported(`${url}${path}`) as Exported;
    const name = say(`${file.name}, prueba`, `${file.name}, trial`);
    await publish(new RetellApi({ apiKey: key, ...asking(context) }), business, { ...exported, agent: { ...exported.agent, agent_name: name } }, TRIAL_FILE);
    print(
      say(
        `\nListo. Habla con él:\n  1. Abre https://dashboard.retellai.com y entra en el asistente «${name}».\n  2. En Test, elige Audio y toca Run test.\n  3. Cuelga con End the call.\n\nCada minuto gasta unos 12 centavos del saldo de Retell. Pasar la llamada a una persona no se puede probar así.\nDeja esto abierto. Para terminar: Ctrl+C.`,
        `\nReady. Talk with it:\n  1. Open https://dashboard.retellai.com and go into the assistant "${name}".\n  2. In Test, choose Audio and press Run test.\n  3. Hang up with End the call.\n\nEach minute uses about 12 cents of the balance of Retell. Passing the call to a person cannot be tried like this.\nLeave this open. To finish: Ctrl+C.`,
      ),
    );
    while ((await ask?.("")) !== undefined);
    print(say("\nTerminó. El asistente de prueba se queda en tu cuenta y no cuesta nada: la próxima vez se usa el mismo.", "\nDone. The assistant of the trial stays in your account and costs nothing: the same one is used next time."));
    return 0;
  } finally {
    closeTunnel();
    server?.close();
    await rooms.close();
  }
}

/** Whether what is asked there arrives here. */
async function answers(context: Context, url: string): Promise<boolean> {
  const { fetch: get = fetch } = using(context);
  const wait = context.wait ?? sleep;
  for (let turn = 0; turn < ADDRESS_TRIES; turn++) {
    const isThere = await get(`${url}/health`, { signal: AbortSignal.timeout(5000) }).then(({ ok }) => ok, () => false);
    if (isThere) return true;
    await wait(1000);
  }
  return false;
}
