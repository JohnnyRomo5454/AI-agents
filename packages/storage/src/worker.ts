import { AppError, type Clock, type ErrorCode, type Job, type JobWorker, type TenantId } from "@ai-agents/contracts";
import { abortError, isRetryable, maskContacts, retry, sleep, systemRandom, toAppError, type Alerts, type Logger, type Random } from "@ai-agents/core";
import { toJob, type JobRow } from "./jobs.ts";
import type { PostgresStorage } from "./storage.ts";
import { iso } from "./tenant.ts";

export interface WorkerOptions {
  storage: PostgresStorage;
  clock: Clock;
  logger: Logger;
  /** Where the jobs that failed for good are reported. */
  alerts: Alerts;
  random?: Random;
  /** Jobs at the same time. Default 5. */
  concurrency?: number;
  /** Wait when there is nothing to do. Default 500. */
  pollMs?: number;
  /** After this time without a sign of life, another worker takes the job. It is renewed while the job runs. Default 60 seconds. */
  leaseMs?: number;
  /** A job that takes longer is cancelled and counts as failed. Default 10 minutes. */
  timeoutMs?: number;
  /** First wait before another attempt; each one waits four times more, up to an hour. Default 5 seconds. */
  retryDelayMs?: number;
  /** How long `stop` waits for the running jobs before cancelling them. Default 30 seconds. */
  stopMs?: number;
  /**
   * A job whose last attempt ended with its process, so its handler could not do anything about it. Any worker finds
   * it, also one that does not handle that type: give it to all of them.
   */
  onLost?: (job: Job) => Promise<void>;
  /** Around each job, to measure it. It must run the job and let its error through. */
  around?: (job: Job, work: () => Promise<void>) => Promise<void>;
}

type Handler = (job: Job, signal: AbortSignal) => Promise<void>;

const MAX_DELAY_MS = 60 * 60_000;
/** A handler that ignores its signal cannot be stopped, only left behind. */
const IGNORED_MS = 1000;
/** Trying again gives the same answer. */
const PERMANENT: ReadonlySet<ErrorCode> = new Set(["invalid_input", "unauthorized", "forbidden", "not_found", "not_supported"]);

export const isPermanent = (error: unknown): boolean => PERMANENT.has(toAppError(error).code);

/** Why a job stopped before its end, as the reason of its signal. */
const LOST = new AppError("conflict", "Another worker has this job now");
const STOPPING = new AppError("unavailable", "The worker is stopping");

/** For the panel and the alerts. Only an `AppError` promises that its message has no data of a customer. */
const describeError = (error: unknown): string => {
  const { code, message } = toAppError(error);
  return error instanceof AppError ? maskContacts(`${code}: ${message}`).slice(0, 500) : `${code}: unexpected error, see the log`;
};

export class PostgresJobWorker implements JobWorker {
  readonly #options: Required<Omit<WorkerOptions, "random">> & { random: Random };
  readonly #handlers = new Map<string, Handler>();
  readonly #running = new Map<Promise<void>, AbortController>();
  #polling: Promise<void> | undefined;
  #stopper = new AbortController();

  constructor(options: WorkerOptions) {
    this.#options = {
      random: systemRandom,
      concurrency: 5,
      pollMs: 500,
      leaseMs: 60_000,
      timeoutMs: 10 * 60_000,
      retryDelayMs: 5000,
      stopMs: 30_000,
      around: (_, work) => work(),
      onLost: () => Promise.resolve(),
      ...options,
    };
  }

  on(type: string, handler: Handler): void {
    if (this.#handlers.has(type)) throw new AppError("invalid_input", `The jobs "${type}" already have a handler`);
    this.#handlers.set(type, handler);
  }

  start(): void {
    if (this.#polling !== undefined) return;
    this.#stopper = new AbortController();
    this.#polling = this.#poll(this.#stopper.signal);
  }

  async stop(): Promise<void> {
    this.#stopper.abort();
    await this.#polling;
    this.#polling = undefined;
    if (await this.#allEndIn(this.#options.stopMs)) return;
    this.#options.logger.warn("Jobs cancelled to stop the worker", { jobs: this.#running.size });
    for (const controller of this.#running.values()) controller.abort(STOPPING);
    await this.#allEndIn(IGNORED_MS * 2);
  }

  /** Runs what is due until there is nothing left, and returns how many. For scripts, demos and tests. */
  async runDue(): Promise<number> {
    for (let count = 0; ; count++) {
      const row = await this.#claim();
      if (row === undefined) return count;
      await this.#process(row, new AbortController());
    }
  }

  async #allEndIn(ms: number): Promise<boolean> {
    const timer = new AbortController();
    const ended = Promise.all(this.#running.keys()).then(() => true);
    const late = sleep(ms, timer.signal).then(
      () => false,
      () => false,
    );
    const result = await Promise.race([ended, late]);
    timer.abort();
    return result;
  }

  async #poll(signal: AbortSignal): Promise<void> {
    const { concurrency, pollMs, logger } = this.#options;
    let failures = 0;
    while (!signal.aborted) {
      let row: JobRow | undefined;
      try {
        if (this.#running.size < concurrency) row = await this.#claim();
        failures = 0;
      } catch (error) {
        failures++;
        logger.error("The queue could not be read", { error: toAppError(error), failures });
      }
      if (row !== undefined) {
        const controller = new AbortController();
        const work: Promise<void> = this.#process(row, controller).finally(() => this.#running.delete(work));
        this.#running.set(work, controller);
        continue;
      }
      // A job that ends leaves a place, and maybe its conversation has another one waiting.
      const wakeUp = new AbortController();
      const wait = sleep(Math.min(pollMs * 2 ** Math.min(failures, 6), 30_000), AbortSignal.any([signal, wakeUp.signal]));
      await Promise.race([wait.catch(() => undefined), ...this.#running.keys()]);
      wakeUp.abort();
    }
  }

  async #claim(): Promise<JobRow | undefined> {
    const { storage, clock, leaseMs } = this.#options;
    const now = clock.now();
    const { dead, claimed } = await storage.forWorker(async (sql) => {
      const lost = await sql.query<JobRow>("select * from recover_lost_jobs($1::timestamptz)", [iso(now)]);
      const { rows } = await sql.query<JobRow>("select * from claim_job($1::text[], $2::timestamptz, $3::timestamptz)", [
        [...this.#handlers.keys()],
        iso(now),
        iso(new Date(now.getTime() + leaseMs)),
      ]);
      return { dead: lost.rows, claimed: rows[0] };
    });
    for (const row of dead) {
      await this.#report(row, row.last_error ?? "timeout");
      const job = toJob(row);
      try {
        await storage.insideTenant(job.tenantId, () => this.#options.onLost(job));
      } catch (error) {
        this.#options.logger.error("Nobody could be told about a lost job", { tenantId: job.tenantId, jobId: job.id, error });
      }
    }
    return claimed;
  }

  async #process(row: JobRow, controller: AbortController): Promise<void> {
    const { storage, timeoutMs } = this.#options;
    const job = toJob(row);
    const logger = this.#options.logger.child("worker", { tenantId: job.tenantId, conversationId: job.conversationId, jobId: job.id, type: job.type });
    const { signal } = controller;
    const timer = setTimeout(() => controller.abort(new AppError("timeout", "The job took too long")), timeoutMs);
    const done = new AbortController();
    const heartbeat = this.#keepLease(row, controller, done.signal, logger);

    let failure: { error: unknown } | undefined;
    try {
      const handler = this.#handlers.get(job.type);
      if (handler === undefined) throw new AppError("not_supported", `Nobody handles the jobs "${job.type}"`);
      const work = storage.insideTenant(job.tenantId, async () => this.#options.around(job, () => handler(job, signal)));
      await Promise.race([work, ignoredSignal(signal, done.signal)]);
      // It ended well although it was told to stop: the work is done, and saying so avoids repeating it.
    } catch (error) {
      failure = { error: signal.aborted ? abortReason(signal) : error };
    } finally {
      clearTimeout(timer);
      done.abort();
      await heartbeat;
    }

    try {
      await retry(() => this.#close(row, failure, logger), { attempts: 3, shouldRetry: isRetryable });
    } catch (error) {
      // Its lease will end, and another worker will run it again.
      logger.error("The end of a job could not be saved", { error: toAppError(error) });
    }
  }

  /** Renews the lease while the job runs. Losing it cancels the job. */
  async #keepLease(row: JobRow, controller: AbortController, done: AbortSignal, logger: Logger): Promise<void> {
    const { clock, leaseMs } = this.#options;
    for (;;) {
      try {
        await sleep(leaseMs / 3, done);
      } catch {
        return;
      }
      try {
        const now = clock.now();
        const isMine = await this.#updateMine(row, "lease_until = $5::timestamptz", iso(new Date(now.getTime() + leaseMs)));
        if (isMine) continue;
        controller.abort(LOST);
        return;
      } catch (error) {
        logger.warn("The lease of a job could not be renewed", { error: toAppError(error) });
      }
    }
  }

  /** Changes the job only while this worker holds it: running, with this claim, and with the lease alive. */
  async #updateMine(row: JobRow, changes: string, ...params: unknown[]): Promise<boolean> {
    const { storage, clock } = this.#options;
    return storage.forWorker(async (sql) => {
      const { count } = await sql.query(
        `update jobs set ${changes}
         where tenant_id = $1 and id = $2 and claim = $3::int and status = 'running' and lease_until > $4::timestamptz`,
        [row.tenant_id, row.id, row.claim, iso(clock.now()), ...params],
      );
      return count > 0;
    });
  }

  async #close(row: JobRow, failure: { error: unknown } | undefined, logger: Logger): Promise<void> {
    if (failure === undefined) {
      const isMine = await this.#updateMine(row, "status = 'done', lease_until = null, last_error = null, finished_at = $4::timestamptz");
      if (!isMine) logger.warn("A job ended after losing its lease: another worker has it, or it was deleted");
      return;
    }
    const { error } = failure;
    if (error === LOST) return logger.warn("A job was cancelled: another worker has it, or it was deleted");
    if (error === STOPPING) {
      // It did not fail, so it does not spend an attempt.
      await this.#updateMine(row, "status = 'queued', lease_until = null, attempt = attempt - 1, run_at = $4::timestamptz");
      return;
    }

    const { clock, retryDelayMs, random } = this.#options;
    const text = describeError(error);
    const isDead = row.attempt >= row.max_attempts || isPermanent(error);
    if (isDead) {
      const isMine = await this.#updateMine(row, "status = 'dead', lease_until = null, finished_at = $4::timestamptz, last_error = $5", text);
      logger.error("Job failed for good", { attempt: row.attempt, error });
      if (isMine) await this.#report(row, text);
      return;
    }
    const step = Math.min(MAX_DELAY_MS, retryDelayMs * 4 ** (row.attempt - 1));
    const delayMs = Math.round(step * (0.5 + random() * 0.5));
    const runAt = iso(new Date(clock.now().getTime() + delayMs));
    await this.#updateMine(row, "status = 'queued', lease_until = null, run_at = $5::timestamptz, last_error = $6", runAt, text);
    logger.warn("Job failed: it will be tried again", { attempt: row.attempt, delayMs, error });
  }

  async #report(row: JobRow, error: string): Promise<void> {
    await this.#options.alerts.send({
      level: "critical",
      title: "A job failed for good",
      message: `${row.type}: ${error}`,
      tenantId: row.tenant_id as TenantId,
      context: { jobId: row.id, type: row.type, attempts: row.attempt },
    });
  }
}

const abortReason = (signal: AbortSignal): unknown => (signal.reason instanceof AppError ? signal.reason : abortError(signal));

/** Rejects a moment after the signal, for the handlers that do not listen to it. */
async function ignoredSignal(signal: AbortSignal, done: AbortSignal): Promise<never> {
  await new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
  await sleep(IGNORED_MS, done).catch(() => undefined);
  throw abortReason(signal);
}
