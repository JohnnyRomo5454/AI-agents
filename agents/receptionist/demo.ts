/** The calls of the demo in a terminal. No keys, no network, same output every time. To see and hear them: `npm run demo:receptionist`. */
import { openBrightHome } from "@ai-agents/support/testing";
import { recordCalls } from "./demo/record.ts";

const { knowledge, close } = await openBrightHome();
await recordCalls(knowledge, (line) => console.log(line));
await close();
