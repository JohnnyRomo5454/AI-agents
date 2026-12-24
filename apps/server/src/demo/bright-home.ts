/** The business of `npm run dev`: Bright Home, an invented company, with its support agent and its document reader. */
import { AppError } from "@ai-agents/contracts";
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

/** Its CRM is only for the invented company: a request of a real one would be lost in memory, after telling the customer that the team has it. */
class DemoCrm extends MemoryCrm {
  override async createLead(...[tenantId, lead, key]: Parameters<MemoryCrm["createLead"]>): ReturnType<MemoryCrm["createLead"]> {
    if (tenantId !== BRIGHT_HOME) throw new AppError("not_supported", "This business has no CRM connected");
    return super.createLead(tenantId, lead, key);
  }
}

export const brightHome: DemoBusiness = {
  tenantId: BRIGHT_HOME,
  name: "Bright Home",
  blueprint: brightHomeBlueprint,
  documents: () =>
    brightHomeDocuments.map(({ file, title, collection, type, validUntil }) => ({ title, collection, type, content: brightHomeContent(file), ...(validUntil === undefined ? {} : { validUntil }) })),
  tools: ({ clock, countAttempt }) => createSupportTools({ orders: brightHomeOrders(clock), crm: new DemoCrm(), countAttempt, timeZone: TIME_ZONE }),
  model: supportModel,
  reader: () => ({ definitions, model: mockReader(definitions), policy: () => ({ mode: "auto", defaultCurrency: "USD" }) }),
  evaluations: (tenantId, agentId) => (tenantId === BRIGHT_HOME && agentId === brightHomeBlueprint.id ? supportSuite : undefined),
  prices: brightHomePrices,
  tunings: brightHomeTunings,
};
