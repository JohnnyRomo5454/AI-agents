/**
 * npm run smoke -- --provider claude [--max-usd 0.10]
 *
 * Calls the real provider, so it needs its key and it costs money, never more than the limit.
 */
import { parseArgs } from "node:util";
import {
  API_KEY_VARIABLES,
  PROVIDER_NAMES,
  createEmbeddings,
  createModel,
  defaultTiers,
  providerPrices,
  type ProviderName,
} from "../src/index.ts";
import { smoke } from "../src/smoke.ts";

const { values } = parseArgs({ options: { provider: { type: "string" }, "max-usd": { type: "string", default: "0.10" } } });
const provider = PROVIDER_NAMES.find((name) => name === values.provider);
const capUsd = Number(values["max-usd"]);

async function main(name: ProviderName): Promise<number> {
  const variable = API_KEY_VARIABLES[name];
  const apiKey = process.env[variable];
  if (apiKey === undefined || apiKey === "") {
    console.log(`Nothing to do: ${variable} is not set.`);
    return 0;
  }
  const { smart, fast } = defaultTiers(name);
  const result = await smoke({
    model: createModel(name, { apiKey }),
    tiers: { smart: smart.model, fast: fast.model },
    ...(name === "claude" ? {} : { embeddings: createEmbeddings(name, { apiKey }) }),
    prices: providerPrices(),
    capUsd,
    print: (line) => console.log(line),
  });
  return result.failed.length > 0 ? 1 : 0;
}

if (provider === undefined || !(capUsd > 0)) {
  console.error(`Usage: npm run smoke -- --provider ${PROVIDER_NAMES.join("|")} [--max-usd 0.10]`);
  process.exitCode = 2;
} else if (process.env["CI"] !== undefined) {
  console.error("The smoke test spends money: it never runs in CI.");
  process.exitCode = 2;
} else {
  process.exitCode = await main(provider);
}
