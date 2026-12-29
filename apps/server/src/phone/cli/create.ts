/** `create`: the assistant of a business in Retell, from its file. The second time it changes the one that it made. */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AppError } from "@ai-agents/contracts";
import { z } from "zod";
import { incomingPath, textsPath, voicePath } from "../../http/phone.ts";
import { FILE, inspectBusiness, MADE_FILE, type BusinessFolder } from "../folder.ts";
import { keyOf, missingKeys } from "../keys.ts";
import type { PhoneLine } from "../line.ts";
import { RetellApi } from "../retell-api.ts";
import { leftFromExample } from "./check.ts";
import { addressOf, asking, type Context } from "./context.ts";
import { withLine } from "./here.ts";
import { problemIn } from "./problems.ts";

const madeSchema = z.object({ platform: z.literal("retell"), llmId: z.string().optional(), agentId: z.string().optional() });
type Made = z.infer<typeof madeSchema>;

export interface Exported {
  llm: Record<string, unknown>;
  agent: Record<string, unknown> & { response_engine: { type: string; llm_id: string } };
}

async function madeFor({ path }: BusinessFolder, name: string): Promise<Made> {
  const file = join(path, name);
  return existsSync(file) ? madeSchema.parse(JSON.parse(await readFile(file, "utf8"))) : { platform: "retell" };
}
/** After each step: one that fails in the middle is continued, and nothing is made twice. */
const keep = ({ path }: BusinessFolder, name: string, made: Made): Promise<void> => writeFile(join(path, name), `${JSON.stringify(made, null, 2)}\n`);

/** Gives the version that was published. What it made is remembered in `file`, in the folder of the business. */
export async function publish(api: RetellApi, business: BusinessFolder, { llm, agent }: Exported, file = MADE_FILE): Promise<{ agentId: string; version: number; isNew: boolean }> {
  const made = await madeFor(business, file);
  let known = made.agentId === undefined ? undefined : await api.agent(made.agentId).catch((error: unknown) => {
    // Somebody deleted it in the console: another one is made.
    if (error instanceof AppError && error.code === "not_found") return undefined;
    throw error;
  });
  if (known === undefined) {
    const llmId = made.agentId === undefined && made.llmId !== undefined ? made.llmId : (await api.createLlm(llm)).llm_id;
    await keep(business, file, { platform: "retell", llmId });
    const created = await api.createAgent({ ...agent, response_engine: { ...agent.response_engine, llm_id: llmId } });
    await keep(business, file, { platform: "retell", llmId, agentId: created.agent_id });
    await api.publish(created.agent_id, created.version);
    return { agentId: created.agent_id, version: created.version, isNew: true };
  }
  // What answers calls is never changed under them: a draft is, and then it takes its place.
  if (known.is_published !== false) {
    await api.createVersion(known.agent_id, known.version);
    known = await api.agent(known.agent_id);
  }
  const { llm_id: llmId, version: llmVersion } = known.response_engine;
  if (llmId === undefined) throw new AppError("conflict", `The agent ${known.agent_id} is of another kind now. Delete ${file} to make another one`);
  await api.updateLlm(llmId, llmVersion ?? known.version, llm);
  const { response_engine: _, ...rest } = agent;
  await api.updateAgent(known.agent_id, known.version, rest);
  await api.publish(known.agent_id, known.version);
  return { agentId: known.agent_id, version: known.version, isNew: false };
}

function ownWords(context: Context, line: PhoneLine, url: string): void {
  const { print, say } = context;
  const { file } = line;
  print(say("\nLo que falta, a mano:", "\nWhat is left, by hand:"));
  const steps = [
    say(`Copia la carpeta de ${line.tenantId} a tu servidor y reinícialo. Sin eso el asistente contesta, pero no puede tomar recados.`, `Copy the folder of ${line.tenantId} to your server and start it again. Without it the assistant answers, but it cannot take messages.`),
    say(`Llama tú primero a ${file.line.number ?? "tu número"}. Deja un recado y mira que llegue el aviso.`, `Call ${file.line.number ?? "your number"} yourself first. Leave a message, and see that the notice arrives.`),
    say("Después, en el teléfono del negocio, activa el desvío de llamadas hacia ese número.", "Then, in the phone of the business, turn on the forwarding of calls to that number."),
    ...(line.readText === undefined ? [] : [say(`En Twilio, en el número de los mensajes, "A message comes in": ${url}${textsPath(line)}`, `In Twilio, in the number of the texts, "A message comes in": ${url}${textsPath(line)}`)]),
  ];
  for (const [index, step] of steps.entries()) print(`  ${index + 1}. ${step}`);
}

export async function create(context: Context, id: string, { url: given, isDryRun = false }: { url?: string; isDryRun?: boolean } = {}): Promise<number> {
  const { folder, print, say } = context;
  const inspected = await inspectBusiness(folder, id);
  if ("problems" in inspected) {
    for (const problem of inspected.problems) print(`  - ${problemIn(context, problem)}`);
    return 1;
  }
  const { business } = inspected;
  const { file, keys } = business;
  const url = addressOf(context, given);
  const stops = [
    ...leftFromExample(file).map((place) => say(`${place}: todavía es del ejemplo`, `${place}: it is still of the example`)),
    ...(file.line.platform === "retell" && file.line.voiceId === undefined ? [say(`Falta line.voiceId. Las voces: npm run phone -- voices ${id} --es`, `line.voiceId is missing. The voices: npm run phone -- voices ${id}`)] : []),
    ...missingKeys(file, keys).map(({ name }) => say(`Falta ${name}`, `${name} is missing`)),
    ...(url === undefined ? [say("Falta PUBLIC_URL, o --url, con la dirección https de tu servidor", "PUBLIC_URL, or --url, is missing, with the https address of your server")] : []),
  ];
  if (!isDryRun && stops.length > 0) {
    print(say("Todavía no se puede:", "It cannot be done yet:"));
    for (const stop of stops) print(`  - ${stop}`);
    return 1;
  }
  const address = url ?? "https://your-server.test";

  const onNumber = (line: PhoneLine, agentId: string) => ({ nickname: file.name, inbound_agents: [{ agent_id: agentId, agent_version: "latest_published", weight: 1 }], inbound_webhook_url: `${address}${incomingPath(line)}`, fallback_number: file.team.phone });
  const { number } = file.line;
  const isRetell = file.line.platform === "retell";

  if (isDryRun || !isRetell) {
    const text = await withLine(
      business,
      context,
      async (line) => {
        const exported = line.exported(`${address}${voicePath(line)}`) as object;
        return JSON.stringify({ ...exported, ...(isRetell && number !== undefined ? { number: { phone_number: number, ...onNumber(line, "REPLACE_WITH_AGENT_ID") } } : {}) }, null, 2);
      },
      { isTrial: true },
    );
    if (isDryRun) {
      print(text);
      if (stops.length > 0) print(say(`\nEsto es una prueba. Para hacerlo de verdad: ${stops.join("; ")}.`, `\nThis is a trial. To do it for real: ${stops.join("; ")}.`));
      return 0;
    }
    const out = join(business.path, "vapi.json");
    await writeFile(out, `${text}\n`);
    print(say(`Escrito en ${out}. En Vapi el asistente se crea a mano, con lo que dice este archivo.`, `Written to ${out}. In Vapi the assistant is created by hand, with what this file says.`));
    return 0;
  }

  return withLine(business, context, async (line) => {
    const exported = line.exported(`${address}${voicePath(line)}`) as Exported;
    const api = new RetellApi({ apiKey: keyOf(keys, "RETELL_API_KEY"), ...asking(context) });
    const { agentId, version, isNew } = await publish(api, business, exported);
    print(isNew ? say(`Asistente creado: ${agentId}`, `Assistant created: ${agentId}`) : say(`Asistente cambiado: ${agentId}, versión ${version}`, `Assistant changed: ${agentId}, version ${version}`));
    if (number === undefined) print(say(`No tiene número: escribe line.number en ${FILE} y vuelve a hacer create.`, `It has no number: write line.number in ${FILE} and run create again.`));
    else {
      await api.updateNumber(number, onNumber(line, agentId));
      print(say(`${number} ya lo contesta el asistente.`, `The assistant answers ${number} now.`));
    }
    if (isNew) ownWords(context, line, address);
    return 0;
  });
}
