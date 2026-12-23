import { writeFileSync } from "node:fs";
import { readDescription, writeTypes } from "./types.ts";

writeFileSync(new URL("../src/api/types.ts", import.meta.url), writeTypes(await readDescription()));
