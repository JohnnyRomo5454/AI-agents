/*
 * Failures made on purpose that fit in one process: a disk that is full, a model that is down or never ends. The
 * ones that need real processes and a real database are in failures.postgres.test.ts.
 */
import type { ModelEvent, ModelProvider, ModelRequest } from "@ai-agents/contracts";
import { AppError } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { demoBlueprint, exampleBusiness, type Booking } from "../demo/example.ts";
import { createWorld, type Visitor, type World } from "./world.ts";

const PRICE = "How much is the oven cleaning?";

/**
 * The database answers as Postgres does without space (SQLSTATE 53100, class "insufficient resources") when
 * something is written to that table. Returns how to free space again.
 */
async function diskFull(world: World, table: string, when = "insert", condition = "true"): Promise<() => Promise<void>> {
  await world.db.transaction((sql) =>
    sql.script(`
      create or replace function disk_is_full() returns trigger language plpgsql as $$
        begin raise exception using errcode = 'disk_full', message = 'could not extend file: No space left on device'; end $$;
      create trigger full_disk before ${when} on ${table} for each row when (${condition}) execute function disk_is_full();
    `),
  );
  return () => world.db.transaction((sql) => sql.script(`drop trigger full_disk on ${table}`));
}

/** Runs what is due again and again, letting the wait before each new attempt pass. */
async function retries(world: World, times = 4): Promise<void> {
  for (let attempt = 0; attempt < times; attempt++) await world.run(120_000);
}

const replies = async (visitor: Visitor): Promise<string[]> => (await visitor.conversation()).messages.filter(({ author }) => author !== "customer").map(({ text }) => text);

async function asksToBook(world: World): Promise<Visitor> {
  const visitor = await world.visitor();
  await visitor.say("m1", "I want to book a visit at 9");
  await world.run();
  expect((await replies(visitor))[0]).toContain("book a visit on Tuesday, July 21 at 09:00");
  return visitor;
}

describe("a full disk", () => {
  it("when a message arrives: it is refused whole, and taken once when it is sent again", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    const free = await diskFull(world, "messages");
    const refused = await visitor.say("m1", PRICE);
    expect(refused.status).toBe(503);
    expect(await refused.text()).not.toMatch(/space|disk|extend|SQL/i);
    await free();

    expect((await visitor.say("m1", PRICE)).status).toBe(202);
    await visitor.say("m1", PRICE);
    await world.run();
    expect((await visitor.conversation()).messages).toEqual([expect.objectContaining({ author: "customer" }), expect.objectContaining({ author: "agent", text: expect.stringContaining("$38") as string })]);
  });

  it("when the answer is written: it waits, and is given once when there is space", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", PRICE);
    const free = await diskFull(world, "messages", "insert", "new.author = 'agent'");
    await world.run();
    expect(await replies(visitor)).toEqual([]);
    await free();
    await retries(world);
    expect(await replies(visitor)).toEqual([expect.stringContaining("$38")]);
  });

  it("when a booking is written down: it is made once, the customer is told, and it stays marked for a person", async () => {
    const world = await createWorld();
    const visitor = await asksToBook(world);
    const free = await diskFull(world, "actions", "update");
    await visitor.say("m2", "yes");
    await world.run();
    await free();
    await retries(world);

    expect(world.booked).toHaveLength(1);
    expect((await replies(visitor)).slice(1)).toEqual([expect.stringContaining("Your code is BH-1")]);
    const open = await world.db.transaction(async (sql) => (await sql.query("select tool from actions where outcome is null")).rows);
    expect(open).toEqual([{ tool: "book_visit" }]);
  });
});

describe("a model that is down", () => {
  it("gives one honest answer, and works again when the provider does", async () => {
    const world = await createWorld();
    const visitor = await world.visitor();
    world.model.before = async () => {
      throw new AppError("unavailable", "The provider answered 529");
    };
    await visitor.say("m1", PRICE);
    await world.run();
    await retries(world);
    expect(await replies(visitor)).toEqual(["I'm having a problem right now. You can try again in a moment, or I can call a person."]);

    world.model.before = undefined;
    await visitor.say("m2", PRICE);
    await world.run();
    expect((await replies(visitor))[1]).toContain("$38");
  });

  it("right after a booking: the booking stays one, and the customer is told", async () => {
    const world = await createWorld();
    const visitor = await asksToBook(world);
    world.model.before = async () => {
      if (world.booked.length > 0) throw new AppError("unavailable", "The provider answered 529");
    };
    await visitor.say("m2", "yes");
    await world.run();
    await retries(world);

    expect(world.booked).toHaveLength(1);
    const told = (await replies(visitor)).slice(1);
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("book a visit on Tuesday, July 21 at 09:00");
  });
});

/** A model that takes for ever, and only stops when it is told to. */
const endless: ModelProvider = {
  name: "mock",
  // eslint-disable-next-line require-yield
  async *stream(_: ModelRequest, signal: AbortSignal): AsyncGenerator<ModelEvent> {
    await new Promise((_, reject) => signal.addEventListener("abort", () => reject(new AppError("timeout", "Stopped waiting")), { once: true }));
  },
};

describe("a model that never ends", () => {
  it("is left after the time limit of the assistant, with one answer and nothing still running", async () => {
    const booked: Booking[] = [];
    const example = exampleBusiness(booked);
    const world = await createWorld({}, { ...example, blueprint: { ...demoBlueprint, limits: { ...demoBlueprint.limits, timeoutMs: 1000 } }, model: () => endless });
    const visitor = await world.visitor();
    await visitor.say("m1", PRICE);
    await world.run();
    await retries(world);
    expect(await replies(visitor)).toEqual(["I couldn't finish this on my own. Would you like to talk to a person?"]);
  });
});
