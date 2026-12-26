/**
 * `try`: a call by writing. The model is a real one, with the same instructions and tools that the platform gets; what
 * it asks for goes through the same code as a real call. Nothing leaves this computer, except what the model reads.
 */
import { buildSystemPrompt } from "@ai-agents/agent-engine";
import type { ModelMessage, ModelProvider, ModelTool, ToolCall, TranscriptTurn } from "@ai-agents/contracts";
import { createLogger, toLocal, writtenMoment } from "@ai-agents/core";
import { API_KEY_VARIABLES, createModel, PROVIDER_NAMES } from "@ai-agents/models";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { KEYS_FILE } from "../folder.ts";
import { openRehearsal, type Rehearsal, type Written } from "../rehearsal.ts";
import { businessOf } from "./ask.ts";
import type { Context } from "./context.ts";

/** A model that asks for tools without end. */
const MAX_STEPS = 8;
const HANG_UP = "hang_up";
const NOTHING: ModelTool["inputSchema"] = { type: "object", properties: {} };

/** The key of any provider, of the environment or of the folder of the businesses. */
async function modelOf({ env, folder }: Context): Promise<ModelProvider | undefined> {
  const file = join(folder, KEYS_FILE);
  const all = { ...(existsSync(file) ? parseEnv(await readFile(file, "utf8")) : {}), ...env };
  for (const name of PROVIDER_NAMES) {
    const apiKey = all[API_KEY_VARIABLES[name]]?.trim() ?? "";
    if (apiKey !== "") return createModel(name, { apiKey });
  }
  return undefined;
}

const BY = {
  es: { telegram: "Telegram", email: "Correo", whatsapp: "WhatsApp", sms: "Mensaje de texto" },
  en: { telegram: "Telegram", email: "Email", whatsapp: "WhatsApp", sms: "Text message" },
} as const;

/** What would have been written to somebody, as they would read it. */
export function showWritten({ print, say, language }: Pick<Context, "print" | "say" | "language">, written: readonly Written[], timeZone: string): void {
  if (written.length === 0) print(say("Nadie habría recibido nada.", "Nobody would have received anything."));
  for (const { by, to, at, text } of written) {
    print(`\n${BY[language][by]}, ${to}, ${writtenMoment(toLocal(at, timeZone), language)}`);
    for (const line of text.split("\n")) print(`  ${line}`);
  }
}

/** Goes on until somebody hangs up. Returns who did. */
export async function converse({ line, clock }: Rehearsal, model: ModelProvider, { ask, print, say, now }: Context): Promise<"caller" | "agent" | "transfer"> {
  const { blueprint, file, gateway, platform } = line;
  const callId = "trial";
  const startedAt = clock.now();
  const transcript: TranscriptTurn[] = [];
  const messages: ModelMessage[] = [];
  const started = now().getTime();
  // The clock of the trial goes with the one of whoever writes.
  const tick = (): number => {
    const passed = now().getTime() - started;
    clock.advance(Math.max(0, startedAt.getTime() + passed - clock.now().getTime()));
    return Math.round(passed / 1000);
  };
  const heard = (speaker: "agent" | "caller", text: string): void => void transcript.push({ speaker, text, atSeconds: tick() });

  const greeting = blueprint.greeting[blueprint.languages[0] ?? "en"];
  await gateway.handle({ type: "call_started", callId, from: "+16045550199", to: file.line.number ?? "", at: startedAt.toISOString() });
  heard("agent", greeting);
  messages.push({ role: "assistant", text: greeting, toolCalls: [] });
  print(`\n  ${greeting}\n`);

  const exported = line.exported("https://trial.test") as { llm?: { general_tools: { type: string; name: string; description: string; parameters?: ModelTool["inputSchema"] }[] } };
  const tools: ModelTool[] = (exported.llm?.general_tools ?? []).map(({ name, description, parameters = NOTHING }) => ({ name, description, inputSchema: parameters }));
  const passing = new Set((exported.llm?.general_tools ?? []).flatMap(({ type, name }) => (type === "transfer_call" ? [name] : [])));
  const system = `${buildSystemPrompt(blueprint)}\n\n# Now\nIt is ${writtenMoment(toLocal(startedAt, file.timeZone), "en")}.`;

  let endedBy: "caller" | "agent" | "transfer" | undefined;
  while (endedBy === undefined) {
    const said = await ask?.("> ");
    if (said === undefined) {
      endedBy = "caller";
      break;
    }
    if (said.trim() === "") continue;
    heard("caller", said);
    messages.push({ role: "user", parts: [{ type: "text", text: said }] });
    for (let step = 0; step < MAX_STEPS && endedBy === undefined; step++) {
      let text = "";
      const calls: ToolCall[] = [];
      for await (const event of model.stream({ system, messages, tools, maxOutputTokens: 500, tier: "smart" }, AbortSignal.timeout(60_000))) {
        if (event.type === "text") text += event.delta;
        if (event.type === "tool_call") calls.push(event.call);
      }
      if (text.trim() !== "") {
        heard("agent", text.trim());
        print(`\n  ${text.trim()}\n`);
      }
      messages.push({ role: "assistant", text, toolCalls: calls });
      if (calls.length === 0) break;
      const results = [];
      for (const call of calls) {
        if (call.name === HANG_UP || passing.has(call.name)) {
          endedBy = call.name === HANG_UP ? "agent" : "transfer";
          results.push({ callId: call.id, ok: true, content: "Done" });
          continue;
        }
        const reply = await gateway.handle({ type: "tool_requested", callId, toolCallId: call.id, tool: call.name, input: call.input, transcript: structuredClone(transcript) });
        print(say(`    (${call.name})`, `    (${call.name})`));
        results.push({ callId: call.id, ok: true, content: JSON.stringify(reply === undefined ? {} : platform.formatToolReply([reply])) });
      }
      messages.push({ role: "tool", results });
    }
  }
  const seconds = tick();
  await gateway.handle({ type: "call_ended", callId, at: clock.now().toISOString(), endedBy, transcript, durationSeconds: seconds });
  return endedBy;
}

export async function tryCall(context: Context, id: string): Promise<number> {
  const { print, say, ask } = context;
  const business = await businessOf(context, id);
  if (business === undefined) return 1;
  const model = await modelOf(context);
  if (model === undefined || ask === undefined) {
    const names = PROVIDER_NAMES.map((name) => API_KEY_VARIABLES[name]).join(", ");
    print(say(`Para hablar con él aquí hace falta la llave de una IA: ${names}. Ponla en ${join(context.folder, KEYS_FILE)}.\nSin llave: npm run demo:phone enseña llamadas ya escritas. Y en Retell, el botón "Test" del asistente habla con él de verdad.`, `To talk with it here, the key of an AI is needed: ${names}. Put it in ${join(context.folder, KEYS_FILE)}.\nWithout one: npm run demo:phone shows calls that are already written. And in Retell, the "Test" button of the assistant really talks with it.`));
    return 1;
  }
  const rehearsal = await openRehearsal(business);
  // Its errors are for whoever is trying it.
  const logger = createLogger({ level: "error" });
  try {
    print(say(`Eres quien llama a ${business.file.name}. Escribe lo que dirías. Para colgar: Ctrl+D.\nEs una prueba: no se reserva ni se envía nada. La IA sí es real, y cobra unos centavos.`, `You are calling ${business.file.name}. Write what you would say. To hang up: Ctrl+D.\nIt is a trial: nothing is booked or sent. The AI is real, and it charges a few cents.`));
    const endedBy = await converse(rehearsal, model, context);
    print(endedBy === "transfer" ? say("La llamada pasa a una persona.", "The call goes to a person.") : endedBy === "agent" ? say("El asistente colgó.", "The assistant hung up.") : say("Colgaste.", "You hung up."));
    await rehearsal.finish();
    print(say("\nLo que habría llegado después:", "\nWhat would have arrived later:"));
    showWritten(context, rehearsal.written, business.file.timeZone);
    return 0;
  } catch (error) {
    logger.error("The trial stopped", { error });
    return 1;
  } finally {
    await rehearsal.close();
  }
}
