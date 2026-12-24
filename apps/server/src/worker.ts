import { AppError, type Job } from "@ai-agents/contracts";
import { isPermanent, PostgresJobWorker } from "@ai-agents/storage";
import { answerConversation, DECIDE, decideApproval } from "./flow/answer.ts";
import { BUDGET_ALERT, sendBudgetAlert } from "./flow/budget.ts";
import { SEND, sendMessage } from "./flow/outbound.ts";
import { ANSWER } from "./flow/receive.ts";
import { callPerson, REMIND, remindHandoff } from "./flow/team.ts";
import type { Runtime } from "./runtime.ts";

function isLastAttempt({ attempt, maxAttempts = 1 }: Job, error: unknown, signal: AbortSignal): boolean {
  // A worker that stops or that lost the job gives it to another one.
  if (signal.aborted && !(signal.reason instanceof AppError && signal.reason.code === "timeout")) return false;
  return attempt >= maxAttempts || isPermanent(error);
}

/** The process ended in the middle of the last attempt: the customer still has to hear something. */
export const onLostJob =
  (runtime: Runtime) =>
  async (job: Job): Promise<void> => {
    if (job.type === ANSWER) await callPerson(runtime, job);
  };

/** Messages sent at once by each process. */
const SENDS_AT_ONCE = 10;

/**
 * Only sends what is already written. Apart from the others: in their line it would wait behind every question of
 * the business that nobody answered yet, although it was answered and paid for.
 */
export function createSendWorker(runtime: Runtime, options: { concurrency?: number; pollMs?: number } = {}): PostgresJobWorker {
  const { storage, clock, logger, alerts } = runtime;
  const worker = new PostgresJobWorker({ storage, clock, logger, alerts, pollMs: 100, concurrency: SENDS_AT_ONCE, around: runtime.measure.job, onLost: onLostJob(runtime), ...options });
  worker.on(SEND, (job) => sendMessage(runtime, job));
  return worker;
}

export function createWorker(runtime: Runtime, options: { concurrency?: number; pollMs?: number; retryDelayMs?: number; random?: () => number } = {}): PostgresJobWorker {
  const { storage, clock, logger, alerts } = runtime;
  const worker = new PostgresJobWorker({ storage, clock, logger, alerts, pollMs: 200, around: runtime.measure.job, onLost: onLostJob(runtime), ...options });
  worker.on(ANSWER, async (job, signal) => {
    try {
      await answerConversation(runtime, job, signal);
    } catch (error) {
      if (isLastAttempt(job, error, signal)) await callPerson(runtime, job);
      throw error;
    }
  });
  worker.on(DECIDE, (job, signal) => decideApproval(runtime, job, signal));
  worker.on(SEND, (job) => sendMessage(runtime, job));
  worker.on(REMIND, (job) => remindHandoff(runtime, job));
  worker.on(BUDGET_ALERT, (job) => sendBudgetAlert(runtime, job));
  return worker;
}
