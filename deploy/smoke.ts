/*
 * The shortest walk through an installation, from outside: the owner signs in, a customer asks on the website and
 * gets an answer from what the business said about itself. `deploy/smoke.sh` runs it before and after a restore.
 *
 *   node deploy/smoke.ts <where it listens> <file to remember the keys in>
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const [base = "http://localhost:8080", memory = "smoke.json"] = process.argv.slice(2);
const SITE = "https://juniper-dental.test";
const known = JSON.parse(readFileSync(memory, "utf8")) as { widgetKey: string; password: string; token?: string };

const fail = (what: string): never => {
  console.error(`FAILED: ${what}`);
  process.exit(1);
};
const post = (path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
  fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

if (!(await fetch(`${base}/ready`)).ok) fail("the server is not ready");
for (const path of ["/panel/", "/widget.js"]) if (!(await fetch(`${base}${path}`)).ok) fail(`${path} is not served`);

const login = await post("/v1/panel/login", { business: "juniper-dental", email: "owner@juniper-dental.test", password: known.password });
if (!login.ok) fail(`the owner cannot sign in: ${String(login.status)}`);

const session = (await (await post("/v1/widget/session", { key: known.widgetKey, ...(known.token === undefined ? {} : { token: known.token }) }, { origin: SITE })).json()) as { token: string };
const headers = { authorization: `Bearer ${session.token}`, origin: SITE };
type Conversation = { messages: { author: string; text: string }[] };
const conversation = async (): Promise<Conversation> => (await (await fetch(`${base}/v1/widget/conversation`, { headers })).json()) as Conversation;

const before = (await conversation()).messages;
if (known.token !== undefined && before.length === 0) fail("the conversation of before is gone");
const sent = await post("/v1/widget/messages", { id: `m${String(before.length)}`, text: "What street is the dental clinic on?" }, headers);
if (sent.status !== 202) fail(`the message was not taken: ${String(sent.status)}`);

const until = Date.now() + 60_000;
for (;;) {
  const { messages } = await conversation();
  const answer = messages.length > before.length + 1 ? messages.at(-1) : undefined;
  if (answer?.author === "agent" && answer.text.includes("Alder Street")) break;
  if (Date.now() > until) fail(`no answer: ${JSON.stringify(messages)}`);
  await new Promise((resolve) => setTimeout(resolve, 500));
}
if (existsSync(memory)) writeFileSync(memory, JSON.stringify({ ...known, token: session.token }));
console.log(before.length === 0 ? "OK: signed in, asked and was answered" : `OK: the ${String(before.length)} messages of before are there, and it goes on answering`);
