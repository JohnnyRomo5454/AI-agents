/** The support agent of Bright Home, as the demo in the terminal puts it together, but with the search that it is given. */
import { AgentEngine, MemoryApprovals, MemoryLedger, ToolRegistry } from "@ai-agents/agent-engine";
import type { AgentBlueprint, Citation, KnowledgeBase, Language, ModelMessage } from "@ai-agents/contracts";
import { createLogger, detectLanguage, ManualClock } from "@ai-agents/core";
import { createGuards } from "@ai-agents/guards";
import { createSearchTool } from "@ai-agents/knowledge";
import { createSupportTools } from "@ai-agents/support";
import { BRIGHT_HOME, brightHomeBlueprint, brightHomeOrders, brightHomePrices, memoryAttempts, MemoryCrm, supportModel, TIME_ZONE } from "@ai-agents/support/bright-home";

/** The day in which the demo happens, so that its documents and visits are always current. */
export const DEMO_NOW = "2026-07-20T15:00:00Z";

export interface Answer {
  text: string;
  citations: Citation[];
  /** What the agent did to answer: the tools it used, in order. */
  tools: string[];
  waitingForYes: boolean;
  /** From now on a person of the team answers, not the agent. */
  handoff: boolean;
}

export async function openAgent(search: Pick<KnowledgeBase, "search">, first: Language) {
  const clock = new ManualClock(DEMO_NOW);
  const crm = new MemoryCrm();
  const engine = new AgentEngine({
    model: supportModel(),
    guards: createGuards(),
    tools: new ToolRegistry([createSearchTool(search), ...createSupportTools({ orders: brightHomeOrders(clock), crm, countAttempt: memoryAttempts(clock), timeZone: TIME_ZONE })]),
    prices: brightHomePrices,
    expectedModel: "mock-1",
    clock,
    logger: createLogger({ level: "error", sink: () => undefined }),
    approvals: new MemoryApprovals(),
    ledger: new MemoryLedger(),
    reserveBudget: async () => ({ settle: async () => undefined }),
  });
  const blueprint: AgentBlueprint = { ...brightHomeBlueprint, tenantId: BRIGHT_HOME, version: 1 };
  const history: ModelMessage[] = [];
  let language = first;
  let turn = 0;

  return {
    greeting: brightHomeBlueprint.greeting[first] ?? "",
    crm,
    get language() {
      return language;
    },
    async say(message: string): Promise<Answer> {
      language = detectLanguage(message) ?? language;
      const run = engine.run({ runId: `page-${++turn}`, conversationId: "page", blueprint, language, history, message });
      const answer: Answer = { text: "", citations: [], tools: [], waitingForYes: false, handoff: false };
      for await (const event of run) {
        if (event.type === "tool_finished") answer.tools.push(event.tool);
        if (event.type === "approval_needed") answer.waitingForYes = true;
        if (event.type === "handoff") answer.handoff = true;
        // The page writes each source under the answer, so the numbers that point to them are left out.
        if (event.type === "finished") Object.assign(answer, { text: event.result.text.replace(/ ?\[\d+\]/g, ""), citations: event.result.citations });
      }
      history.push(...run.messages);
      return answer;
    },
  };
}
