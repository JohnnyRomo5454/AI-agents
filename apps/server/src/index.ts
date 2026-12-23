/** Public entry: other packages can import only what is exported here. */
export { readConfig, type Config } from "./config.ts";
export { connectChannel, type NewConnection } from "./connect-channel.ts";
export { assemble, type Assembly, type RuntimeParts } from "./create.ts";
export { createApp, type AppOptions } from "./http/app.ts";
export { demoBlueprint, demoModel, demoPrices, demoTools, demoTunings, DEMO_TENANT, type Booking } from "./demo/business.ts";
export { seedDemo, type Business, type Demo } from "./demo/seed.ts";
export { widgetKey } from "./http/widget.ts";
export { webhookPath } from "./http/webhooks.ts";
export type { Runtime } from "./runtime.ts";
export { DEFAULT_SETTINGS, type Settings } from "./settings.ts";
export { start, type Running } from "./start.ts";
