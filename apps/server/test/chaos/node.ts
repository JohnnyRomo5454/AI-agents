/* A real server or worker (start.ts) that a test can stop, kill or make fail. */
import { readConfig, start } from "../../src/index.ts";
import { chaosBusiness, type Faults } from "./business.ts";

const { CHAOS_CALENDAR = "", CHAOS_MODEL_MS = "0", CHAOS_HANG } = process.env;
const business = chaosBusiness({
  calendar: CHAOS_CALENDAR,
  modelMs: Number(CHAOS_MODEL_MS),
  ...(CHAOS_HANG === undefined ? {} : { hang: CHAOS_HANG as NonNullable<Faults["hang"]> }),
  reached: (where) => process.send?.({ reached: where }),
});
const running = await start(readConfig(), { business });
process.once("SIGTERM", () => void running.stop().then(() => process.exit(0)));
process.send?.({ url: running.url ?? "" });
