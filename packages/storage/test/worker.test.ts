import { AppError, type Job, type NewJob, type TenantId } from "@ai-agents/contracts";
import { Alerts, MockAlertChannel, sleep } from "@ai-agents/core";
import { beforeEach, describe, expect, it } from "vitest";
import { PostgresJobWorker, PostgresStorage, type WorkerOptions } from "../src/index.ts";
import { TOOLS, logger, logs, talkTo, useStorage } from "./helpers.ts";

const t = useStorage();
let alerts: MockAlertChannel;

beforeEach(async () => {
  alerts = new MockAlertChannel();
  // The workers take jobs of every tenant, so they would also take the ones of other tests.
  await t.admin("delete from jobs");
});

function newWorker(options: Partial<WorkerOptions> = {}): PostgresJobWorker {
  return new PostgresJobWorker({
    storage: t.storage,
    clock: t.clock,
    logger,
    alerts: new Alerts({ channels: [alerts], clock: t.clock }),
    random: () => 1,
    pollMs: 5,
    ...options,
  });
}

const enqueue = (tenantId: TenantId, job: Partial<NewJob> = {}) =>
  t.storage.forTenant(tenantId, (store) => store.jobs.enqueue({ type: "answer", payload: null, ...job }));

const jobs = (columns = "id, status, attempt") => t.admin(`select ${columns} from jobs order by seq`);

/** Waits for something that another part of the program does. */
async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 1000; tries++) {
    if (await condition()) return;
    await sleep(5);
  }
  throw new Error("It never happened");
}

const allEnded = async (): Promise<boolean> => (await t.admin("select 1 from jobs where status in ('queued', 'running')")).length === 0;

describe("adding a job", () => {
  it("happens with the data that causes it, or not at all", async () => {
    const tenantId = await t.newTenant();
    const { id } = await talkTo(t.storage, tenantId);
    const receive = (fail: boolean) =>
      t.storage.forTenant(tenantId, async (store) => {
        await store.messages.add({ conversationId: id, author: "customer", text: "Hi", citations: [], externalId: "e1" });
        await store.jobs.enqueue({ type: "answer", payload: null });
        if (fail) throw new Error("the process died here");
      });
    await expect(receive(true)).rejects.toThrow();
    expect(await jobs()).toEqual([]);
    await receive(false);
    expect(await jobs()).toHaveLength(1);
  });

  it("with the same key is one job, also at the same time and after it ended", async () => {
    const tenantId = await t.newTenant();
    const added = await Promise.all(Array.from({ length: 5 }, () => enqueue(tenantId, { dedupeKey: "wamid.1" })));
    expect(added.filter(({ created }) => created)).toHaveLength(1);
    expect(new Set(added.map(({ id }) => id)).size).toBe(1);
    const worker = newWorker();
    worker.on("answer", async () => undefined);
    expect(await worker.runDue()).toBe(1);
    expect(await enqueue(tenantId, { dedupeKey: "wamid.1" })).toEqual({ id: added[0]?.id, created: false });
    expect(await worker.runDue()).toBe(0);
  });

  it("gives the handler everything it was given", async () => {
    const tenantId = await t.newTenant();
    const { id: conversationId } = await talkTo(t.storage, tenantId);
    const job = { type: "answer", payload: { text: "ñ", list: [1, null] }, conversationId, concurrencyKey: "c", dedupeKey: "d", maxAttempts: 2, runAt: t.clock.now().toISOString() };
    const { id } = await enqueue(tenantId, job);
    const seen: Job[] = [];
    const worker = newWorker();
    worker.on("answer", async (one) => void seen.push(one));
    await worker.runDue();
    expect(seen).toEqual([{ ...job, id, tenantId, attempt: 1 }]);
  });
});

describe("a line of jobs", () => {
  it("processes ten messages in a row in order and one at a time, with three workers", async () => {
    const tenantId = await t.newTenant();
    for (let index = 0; index < 10; index++) {
      for (const line of ["laura", "marta"]) await enqueue(tenantId, { payload: { line, index }, concurrencyKey: line });
    }
    const seen: Record<string, number[]> = { laura: [], marta: [] };
    const busy = new Set<string>();
    let together = 0;
    const workers = [newWorker(), newWorker(), newWorker()];
    for (const worker of workers) {
      worker.on("answer", async ({ payload }) => {
        const { line, index } = payload as { line: string; index: number };
        if (busy.has(line)) throw new Error("Two at the same time");
        busy.add(line);
        together = Math.max(together, busy.size);
        // The first ones are the slowest.
        await sleep(10 - index);
        seen[line]?.push(index);
        busy.delete(line);
      });
      worker.start();
    }
    await until(allEnded);
    await Promise.all(workers.map((worker) => worker.stop()));
    const inOrder = Array.from({ length: 10 }, (_, index) => index);
    expect(seen).toEqual({ laura: inOrder, marta: inOrder });
    expect(together).toBe(2);
  });

  it("waits for the one that will be tried again, and goes on when it fails for good", async () => {
    const tenantId = await t.newTenant();
    await enqueue(tenantId, { payload: "first", concurrencyKey: "c", maxAttempts: 2 });
    await enqueue(tenantId, { payload: "second", concurrencyKey: "c" });
    await enqueue(tenantId, { payload: "other", concurrencyKey: "d" });
    const seen: unknown[] = [];
    const worker = newWorker({ retryDelayMs: 1000 });
    worker.on("answer", async ({ payload }) => {
      seen.push(payload);
      if (payload === "first") throw new AppError("unavailable", "down");
    });
    await worker.runDue();
    expect(seen).toEqual(["first", "other"]);
    t.clock.advance(1000);
    await worker.runDue();
    expect(seen).toEqual(["first", "other", "first", "second"]);
  });

  it("that is busy does not hold the other jobs of its tenant", async () => {
    const tenantId = await t.newTenant();
    for (const payload of ["first", "second"]) await enqueue(tenantId, { payload, concurrencyKey: "c" });
    await enqueue(tenantId, { payload: "other" });
    const seen: unknown[] = [];
    const other = newWorker();
    other.on("answer", async ({ payload }) => void seen.push(payload));
    const worker = newWorker();
    worker.on("answer", async ({ payload }) => {
      if (payload === "first") await other.runDue();
      seen.push(payload);
    });
    await worker.runDue();
    expect(seen).toEqual(["other", "first", "second"]);
  });

  it("is not held by a job for later", async () => {
    const tenantId = await t.newTenant();
    const runAt = new Date(t.clock.now().getTime() + 60_000).toISOString();
    await enqueue(tenantId, { payload: "reminder", concurrencyKey: "c", runAt });
    await enqueue(tenantId, { payload: "message", concurrencyKey: "c" });
    const seen: unknown[] = [];
    const worker = newWorker();
    worker.on("answer", async ({ payload }) => void seen.push(payload));
    await worker.runDue();
    expect(seen).toEqual(["message"]);
    t.clock.advance(60_000);
    await worker.runDue();
    expect(seen).toEqual(["message", "reminder"]);
  });

  it("belongs to one tenant: the same key in another does not wait", async () => {
    const [a, b] = [await t.newTenant(), await t.newTenant()];
    await enqueue(a, { concurrencyKey: "c" });
    await enqueue(b, { concurrencyKey: "c" });
    const started: string[] = [];
    const release = Promise.withResolvers<void>();
    const worker = newWorker();
    worker.on("answer", async ({ tenantId }) => {
      started.push(tenantId);
      await release.promise;
    });
    worker.start();
    await until(() => started.length === 2);
    release.resolve();
    await worker.stop();
  });
});

describe("taking jobs", () => {
  it("goes around the tenants, so a big one does not leave the others waiting", async () => {
    const [big, small] = [await t.newTenant(), await t.newTenant()];
    for (let index = 0; index < 5; index++) await enqueue(big);
    t.clock.advance(1000);
    await enqueue(small);
    const seen: string[] = [];
    const worker = newWorker();
    worker.on("answer", async ({ tenantId }) => {
      seen.push(tenantId === big ? "big" : "small");
      t.clock.advance(1);
    });
    await worker.runDue();
    expect(seen.indexOf("small")).toBeLessThanOrEqual(1);
    expect(seen).toHaveLength(6);
  });

  it("leaves the types that this worker does not know for another one", async () => {
    const tenantId = await t.newTenant();
    await enqueue(tenantId, { type: "read_document" });
    const worker = newWorker();
    worker.on("answer", async () => undefined);
    expect(await worker.runDue()).toBe(0);
    expect(await jobs()).toMatchObject([{ status: "queued", attempt: 0 }]);
    expect(() => worker.on("answer", async () => undefined)).toThrow(AppError);
  });

  it("runs each job inside its tenant", async () => {
    const [a, b] = [await t.newTenant(), await t.newTenant()];
    await enqueue(a);
    const worker = newWorker();
    worker.on("answer", async ({ tenantId }) => {
      expect(await t.storage.forTenant(tenantId, async () => "mine")).toBe("mine");
      await t.storage.forTenant(b, async () => "never");
    });
    await worker.runDue();
    expect(alerts.sent).toMatchObject([{ tenantId: a, message: "answer: forbidden: This code works for another tenant" }]);
  });
});

describe("a worker that dies", () => {
  /** Takes the job and disappears without a word. */
  const takeAndDie = async () => {
    const now = t.clock.now().toISOString();
    const until = new Date(t.clock.now().getTime() + 60_000).toISOString();
    const { rows } = await t.storage.forWorker((sql) => sql.query("select * from claim_job('{answer}', $1::timestamptz, $2::timestamptz)", [now, until]));
    expect(rows).toHaveLength(1);
  };

  it("halfway leaves the job to another one, which waits for the lease and then ends it", async () => {
    const tenantId = await t.newTenant();
    await enqueue(tenantId, { concurrencyKey: "c" });
    await enqueue(tenantId, { concurrencyKey: "c" });
    await takeAndDie();
    const attempts: number[] = [];
    const worker = newWorker();
    worker.on("answer", async ({ attempt }) => void attempts.push(attempt));
    t.clock.advance(59_999);
    expect(await worker.runDue()).toBe(0);
    t.clock.advance(1);
    expect(await worker.runDue()).toBe(2);
    expect(attempts).toEqual([2, 1]);
    expect(await jobs()).toMatchObject([{ status: "done" }, { status: "done" }]);
  });

  it("in every attempt leaves a dead job, reported once by two workers", async () => {
    const tenantId = await t.newTenant();
    const { id } = await enqueue(tenantId, { maxAttempts: 1 });
    await takeAndDie();
    t.clock.advance(60_000);
    const workers = [newWorker(), newWorker()];
    for (const worker of workers) worker.on("answer", async () => undefined);
    await Promise.all(workers.map((worker) => worker.runDue()));
    expect(await jobs()).toEqual([{ id, status: "dead", attempt: 1 }]);
    expect(alerts.sent).toMatchObject([{ level: "critical", tenantId, context: { jobId: id, attempts: 1 } }]);
  });
});

describe("a worker that is slow", () => {
  it("cannot close the job when its lease ended and another one has it", async () => {
    const tenantId = await t.newTenant();
    await enqueue(tenantId);
    const [slow, fast] = [newWorker(), newWorker()];
    const [slowEnds, fastEnds] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const started: string[] = [];
    slow.on("answer", async () => {
      started.push("slow");
      await slowEnds.promise;
      throw new AppError("invalid_input", "This would kill the job");
    });
    fast.on("answer", async () => {
      started.push("fast");
      await fastEnds.promise;
    });
    const slowRun = slow.runDue();
    await until(() => started.length === 1);
    t.clock.advance(60_000);
    const fastRun = fast.runDue();
    await until(() => started.length === 2);
    slowEnds.resolve();
    await slowRun;
    expect(await jobs()).toMatchObject([{ status: "running", attempt: 2 }]);
    fastEnds.resolve();
    await fastRun;
    expect(await jobs()).toMatchObject([{ status: "done", attempt: 2 }]);
    expect(alerts.sent).toEqual([]);
  });

  it("cannot close it either when nobody took it yet: it will run again", async () => {
    const tenantId = await t.newTenant();
    await enqueue(tenantId);
    const worker = newWorker();
    let runs = 0;
    worker.on("answer", async () => {
      if (++runs === 1) t.clock.advance(60_000);
    });
    await worker.runDue();
    expect(runs).toBe(2);
    expect(await jobs()).toMatchObject([{ status: "done", attempt: 2 }]);
  });

  it("keeps the job while it gives signs of life", async () => {
    const tenantId = await t.newTenant();
    await enqueue(tenantId);
    const [worker, other] = [newWorker({ leaseMs: 300 }), newWorker()];
    other.on("answer", async () => undefined);
    const lease = async () => ((await jobs("lease_until")) as { lease_until: Date }[])[0]?.lease_until.getTime();
    worker.on("answer", async () => {
      // Three leases long, one third at a time.
      for (let index = 0; index < 9; index++) {
        t.clock.advance(100);
        const expected = t.clock.now().getTime() + 300;
        await until(async () => (await lease()) === expected);
        expect(await other.runDue()).toBe(0);
      }
    });
    expect(await worker.runDue()).toBe(1);
    expect(await jobs()).toMatchObject([{ status: "done", attempt: 1 }]);
  });

  it("is told to stop when the job is no longer its own", async () => {
    const tenantId = await t.newTenant();
    const { id: conversationId } = await talkTo(t.storage, tenantId, "u1");
    await enqueue(tenantId, { conversationId });
    const worker = newWorker({ leaseMs: 30 });
    let reason: unknown;
    worker.on("answer", async (_job, signal) => {
      await t.storage.forTenant(tenantId, (store) => store.privacy.eraseCustomer("whatsapp", "u1"));
      // It can be noticed before the answer of the deletion arrives.
      if (!signal.aborted) await new Promise((resolve) => signal.addEventListener("abort", resolve));
      reason = signal.reason;
      signal.throwIfAborted();
    });
    await worker.runDue();
    expect(reason).toMatchObject({ code: "conflict" });
    expect([await jobs(), alerts.sent]).toEqual([[], []]);
  });

  it("is cancelled when it takes too long, also when it does not listen", async () => {
    const tenantId = await t.newTenant();
    await enqueue(tenantId);
    const worker = newWorker({ timeoutMs: 10 });
    worker.on("answer", () => new Promise(() => undefined));
    await worker.runDue();
    expect(await jobs("status, last_error")).toEqual([{ status: "queued", last_error: "timeout: The job took too long" }]);
  });
});

describe("a job that fails", () => {
  it("waits longer each time, and at the end is visible, reported once and can be tried again", async () => {
    const tenantId = await t.newTenant();
    const { id } = await enqueue(tenantId, { maxAttempts: 4, payload: { text: "Hi" } });
    let isDown = true;
    const worker = newWorker({ retryDelayMs: 5000 });
    worker.on("answer", async () => {
      if (isDown) throw new AppError("unavailable", "The calendar of laura@example.test is down");
    });
    for (const wait of [5000, 20_000, 80_000]) {
      expect(await worker.runDue()).toBe(1);
      t.clock.advance(wait - 1);
      expect(await worker.runDue()).toBe(0);
      expect(alerts.sent).toEqual([]);
      t.clock.advance(1);
    }
    expect(await worker.runDue()).toBe(1);
    const diedAt = t.clock.now().toISOString();
    const dead = () => t.storage.forTenant(tenantId, (store) => store.jobs.listDead({}));
    const { items } = await dead();
    expect(items).toMatchObject([{ id, tenantId, payload: { text: "Hi" }, attempt: 4, diedAt }]);
    expect(items[0]?.error).toMatch(/^unavailable: The calendar of .+ is down$/);
    expect(items[0]?.error).not.toContain("laura@example.test");
    expect(alerts.sent).toHaveLength(1);

    isDown = false;
    const retry = () => t.storage.forTenant(tenantId, (store) => store.jobs.retry(id));
    await retry();
    await expect(retry()).rejects.toMatchObject({ code: "conflict" });
    expect(await worker.runDue()).toBe(1);
    expect((await dead()).items).toEqual([]);
    expect(await jobs()).toEqual([{ id, status: "done", attempt: 1 }]);
  });

  it("for something that will not change is not tried again", async () => {
    const tenantId = await t.newTenant();
    await enqueue(tenantId);
    const worker = newWorker();
    worker.on("answer", async () => Promise.reject(new AppError("not_found", "No such conversation")));
    expect(await worker.runDue()).toBe(1);
    expect(await jobs()).toMatchObject([{ status: "dead", attempt: 1 }]);
  });

  it("with an unexpected error does not show its text, which can have data of a customer", async () => {
    const tenantId = await t.newTenant();
    await enqueue(tenantId, { maxAttempts: 1 });
    const worker = newWorker();
    worker.on("answer", async () => Promise.reject(new Error("cannot read Laura Gomez")));
    await worker.runDue();
    const shown = JSON.stringify([await jobs("last_error"), alerts.sent]);
    expect(shown).toContain("internal: unexpected error");
    expect(shown).not.toContain("Laura");
  });
});

describe("stopping a worker", () => {
  it("ends what is running and takes nothing new", async () => {
    const tenantId = await t.newTenant();
    await enqueue(tenantId);
    await enqueue(tenantId);
    const worker = newWorker({ concurrency: 1 });
    let started = 0;
    worker.on("answer", async () => {
      started++;
      await sleep(30);
    });
    worker.start();
    worker.start();
    await until(() => started === 1);
    await worker.stop();
    expect(await jobs()).toMatchObject([{ status: "done" }, { status: "queued" }]);
    await sleep(20);
    expect(started).toBe(1);

    worker.start();
    await until(allEnded);
    await worker.stop();
    await worker.stop();
  });

  it("gives back what does not end in time, without spending an attempt", async () => {
    const tenantId = await t.newTenant();
    await enqueue(tenantId, { maxAttempts: 1 });
    const worker = newWorker({ stopMs: 10 });
    let started = false;
    worker.on("answer", async (_job, signal) => {
      started = true;
      await sleep(60_000, signal);
    });
    worker.start();
    await until(() => started);
    await worker.stop();
    expect(await jobs()).toMatchObject([{ status: "queued", attempt: 0 }]);
    const next = newWorker();
    next.on("answer", async () => undefined);
    expect(await next.runDue()).toBe(1);
  });
});

describe("a database that does not answer", () => {
  it("does not stop the worker: it goes on when it comes back", async () => {
    const tenantId = await t.newTenant();
    await enqueue(tenantId);
    let failures = 3;
    const { db } = t;
    const storage = new PostgresStorage({
      db: {
        ...db,
        transaction: async (work) => {
          if (failures-- > 0) throw new AppError("unavailable", "Database connection: refused");
          return db.transaction(work);
        },
      },
      clock: t.clock,
      ids: t.ids,
      logger,
      catalog: { tools: TOOLS },
    });
    const worker = newWorker({ storage, pollMs: 1 });
    worker.on("answer", async () => undefined);
    logs.length = 0;
    worker.start();
    await until(allEnded);
    await worker.stop();
    expect(logs.filter((line) => line.includes("The queue could not be read"))).toHaveLength(3);
  });
});
