/** `npm run demo:phone`: four calls to three invented businesses, and what each one leaves. No accounts, no keys, no network. `-- --es` in Spanish. */
import { join } from "node:path";
import { inspectBusiness, openRehearsal, showWritten } from "@ai-agents/server/phone";
import { FakeRetell, playCallOfRetell } from "@ai-agents/voice/testing";
import { CALLS, type DemoCall } from "./demo/calls.ts";

const isSpanish = process.argv.includes("--es");
const say = (es: string, en: string): string => (isSpanish ? es : en);
const print = (line = ""): void => console.log(line);

async function play({ business: id, title, from, now, lines, durationSeconds }: DemoCall): Promise<void> {
  const inspected = await inspectBusiness(join(import.meta.dirname, "businesses"), id);
  if ("problems" in inspected) throw new Error(inspected.problems.join("\n"));
  const { business } = inspected;
  const rehearsal = await openRehearsal(business, { now, repeatable: true });
  const { line, clock, signingKey, deliver } = rehearsal;
  print(`\n--- ${say(title.es, title.en)}\n`);
  const script = { callId: `demo-${id}`, from, to: business.file.line.number ?? "", greeting: line.blueprint.greeting[business.file.languages[0] ?? "en"], lines, ...(durationSeconds === undefined ? {} : { durationSeconds }) };
  for await (const moment of playCallOfRetell({ retell: new FakeRetell({ apiKey: signingKey }), clock, deliver }, script)) {
    if ("speaker" in moment) print(`  ${(moment.speaker === "agent" ? say("Asistente", "Assistant") : say("Cliente", "Caller")).padEnd(10)} ${moment.text}`);
    else if ("request" in moment) print(`${" ".repeat(13)}[${moment.request}: ${moment.answer.data?.status ?? "done"}]`);
    else print(`${" ".repeat(13)}${moment.endedBy === "transfer" ? say("La llamada pasa a una persona.", "The call goes to a person.") : moment.endedBy === "agent" ? say("El asistente cuelga.", "The assistant hangs up.") : say("El cliente cuelga.", "The caller hangs up.")}`);
  }
  await rehearsal.finish();
  showWritten({ print, say, language: isSpanish ? "es" : "en" }, rehearsal.written, business.file.timeZone);
  for (const row of rehearsal.rows) print(`\n${say("La fila en la hoja de cálculo", "The row in the spreadsheet")}\n  ${Object.values(row).filter((cell) => cell !== "").join(" | ")}`);
  await rehearsal.close();
}

print(
  say(
    "Las empresas son inventadas y las llamadas están escritas: ninguna IA decide nada aquí.\nLo que ves funcionar es lo que hay alrededor: el servidor, su calendario, sus límites y sus avisos.",
    "The businesses are invented and the calls are written beforehand: no AI decides anything here.\nWhat you see working is what is around it: the server, its calendar, its limits and its notices.",
  ),
);
for (const call of CALLS) await play(call);
