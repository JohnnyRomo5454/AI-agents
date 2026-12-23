import { PostgresJobWorker } from "@ai-agents/storage";
import { answerConversation, DECIDE, decideApproval } from "./flow/answer.ts";
import { SEND, sendMessage } from "./flow/outbound.ts";
import { ANSWER } from "./flow/receive.ts";
import { REMIND, remindHandoff } from "./flow/team.ts";
import type { Runtime } from "./runtime.ts";

export function createWorker(runtime: Runtime, options: { pollMs?: number; retryDelayMs?: number; random?: () => number } = {}): PostgresJobWorker {
  const { storage, clock, logger, alerts } = runtime;
  const worker = new PostgresJobWorker({ storage, clock, logger, alerts, pollMs: 200, ...options });
  worker.on(ANSWER, (job, signal) => answerConversation(runtime, job, signal));
  worker.on(DECIDE, (job, signal) => decideApproval(runtime, job, signal));
  worker.on(SEND, (job) => sendMessage(runtime, job));
  worker.on(REMIND, (job) => remindHandoff(runtime, job));
  return worker;
}
