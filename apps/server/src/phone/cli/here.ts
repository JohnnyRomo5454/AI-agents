/** The phone of a business in this process, with its real accounts and a database that lasts as long as the command. */
import { AppError } from "@ai-agents/contracts";
import { Alerts, createLogger, randomIds } from "@ai-agents/core";
import { MockEmbeddings } from "@ai-agents/models";
import { migrate, openPglite } from "@ai-agents/storage";
import { assemble } from "../../create.ts";
import { brightHome } from "../../demo/bright-home.ts";
import { randomToken } from "../../secrets.ts";
import type { BusinessFolder } from "../folder.ts";
import type { PhoneLine, Provider, Stage } from "../line.ts";
import { using, type Context } from "./context.ts";

/** For what does not need any account, such as writing what would be created. */
const NOWHERE: Stage = {
  signingKey: "nobody-signs-with-this",
  messenger: (name) => ({ name, send: () => Promise.reject(new AppError("not_supported", "Nothing is sent in a trial")) }),
  sheet: { header: async () => [], add: async () => undefined },
};

const PROVIDERS: readonly Provider[] = ["telegram", "email", "whatsapp", "sms", "google", "cal", "crm", "retell"];

export async function withLine<T>(business: BusinessFolder, context: Context, work: (line: PhoneLine) => Promise<T>, { isTrial = false } = {}): Promise<T> {
  const { fetch } = using(context);
  const clock = { now: context.now };
  const db = await openPglite();
  try {
    await migrate(db);
    const { runtime } = assemble({
      db,
      model: brightHome.model(),
      expectedModel: "mock-1",
      prices: brightHome.prices,
      embeddings: new MockEmbeddings(),
      tunings: brightHome.tunings,
      tools: [],
      clock,
      ids: randomIds,
      logger: createLogger({ level: "error", secrets: Object.values(business.keys) }),
      alerts: new Alerts({ channels: [], clock }),
      serverSecret: randomToken(),
      phones: { businesses: [business], ...(isTrial ? { stage: NOWHERE } : {}), ...(fetch === undefined ? {} : { fetch: Object.fromEntries(PROVIDERS.map((name) => [name, fetch])) }) },
    });
    await runtime.phones?.prepare();
    const line = runtime.phones?.lineOf(business.id);
    if (line === undefined) throw new Error("The phone was not prepared");
    return await work(line);
  } finally {
    await db.close();
  }
}
