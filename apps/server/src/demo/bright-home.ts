/** The business of `npm run dev`: the support agent of Bright Home, an invented company. */
import { createSupportTools } from "@ai-agents/support";
import {
  BRIGHT_HOME,
  brightHomeBlueprint,
  brightHomeContent,
  brightHomeDocuments,
  brightHomeOrders,
  brightHomePrices,
  brightHomeTunings,
  MemoryCrm,
  supportModel,
  TIME_ZONE,
} from "@ai-agents/support/bright-home";
import type { DemoBusiness } from "./seed.ts";

export const brightHome: DemoBusiness = {
  tenantId: BRIGHT_HOME,
  name: "Bright Home",
  blueprint: brightHomeBlueprint,
  documents: () =>
    brightHomeDocuments.map(({ file, title, collection, type, validUntil }) => ({ title, collection, type, content: brightHomeContent(file), ...(validUntil === undefined ? {} : { validUntil }) })),
  tools: ({ clock, countAttempt }) => createSupportTools({ orders: brightHomeOrders(clock), crm: new MemoryCrm(), countAttempt, timeZone: TIME_ZONE }),
  model: supportModel,
  prices: brightHomePrices,
  tunings: brightHomeTunings,
};
