/** `npm run demo:connected`: no keys, no accounts, no network. */
import { runConnected } from "./demo/scenario.ts";

await runConnected((line) => console.log(line));
