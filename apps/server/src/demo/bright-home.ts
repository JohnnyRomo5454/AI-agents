/** The business of `npm run dev`: Bright Home, an invented company, with its support agent and its document reader. */
import { definitions } from "@ai-agents/document-reader";
import { mockReader } from "@ai-agents/document-reader/mock";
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
import { supportSuite } from "@ai-agents/support/suite";
import type { DemoBusiness } from "./seed.ts";

export const brightHome: DemoBusiness = {
  tenantId: BRIGHT_HOME,
  name: "Bright Home",
  blueprint: brightHomeBlueprint,
  documents: () =>
    brightHomeDocuments.map(({ file, title, collection, type, validUntil }) => ({ title, collection, type, content: brightHomeContent(file), ...(validUntil === undefined ? {} : { validUntil }) })),
  tools: ({ clock, countAttempt }) => createSupportTools({ orders: brightHomeOrders(clock), crm: new MemoryCrm(), countAttempt, timeZone: TIME_ZONE }),
  model: supportModel,
  reader: () => ({ definitions, model: mockReader(definitions), policy: () => ({ mode: "auto", defaultCurrency: "USD" }) }),
  evaluations: (tenantId, agentId) => (tenantId === BRIGHT_HOME && agentId === brightHomeBlueprint.id ? supportSuite : undefined),
  prices: brightHomePrices,
  tunings: brightHomeTunings,
};
