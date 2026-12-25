import type { TenantId } from "@ai-agents/contracts";
import type { LiveEvent, PostgresStorage } from "@ai-agents/storage";
import { describe, expect, it } from "vitest";
import { News, type Follower } from "../src/http/streams.ts";

const [HOME, DENTAL] = ["ten_home" as TenantId, "ten_dental" as TenantId];
const LONG = 5000;

/** A database with the events of each visitor, which counts the questions. */
class Database {
  readonly questions: { tenantId: TenantId; visitors: string[] }[] = [];
  readonly #events = new Map<string, LiveEvent[]>();
  #seq = 0;
  isDown = false;

  add(tenantId: TenantId, visitor: string, data: unknown): void {
    const key = `${tenantId}/${visitor}`;
    this.#events.set(key, [...(this.#events.get(key) ?? []), { seq: ++this.#seq, type: "message", data }]);
  }

  get storage(): Pick<PostgresStorage, "forServer"> {
    const forServer = async (tenantId: TenantId, work: (store: never, server: unknown) => unknown): Promise<unknown> =>
      work(undefined as never, {
        events: {
          afterEach: async (visitors: { channelUserId: string; after: number }[], limit: number) => {
            this.questions.push({ tenantId, visitors: visitors.map(({ channelUserId }) => channelUserId) });
            await Promise.resolve();
            if (this.isDown) throw new Error("the database does not answer");
            return visitors.map(({ channelUserId, after }) =>
              (this.#events.get(`${tenantId}/${channelUserId}`) ?? []).filter(({ seq }) => seq > after).slice(0, limit),
            );
          },
        },
      });
    return { forServer: forServer as PostgresStorage["forServer"] };
  }
}

const start = (options: { limit?: number } = {}) => {
  const database = new Database();
  const news = new News({ storage: database.storage, pollMs: 1, ...options });
  const follow = (visitor: string, tenantId = HOME): Follower => news.follow(tenantId, { channelUserId: visitor, agentId: "support", after: 0 });
  return { database, follow };
};
const dataOf = (events: LiveEvent[]): unknown[] => events.map(({ data }) => data);

describe("the news of the open chats", () => {
  it("asks once for all the chats of a business, and gives each one its own", async () => {
    const { database, follow } = start();
    const chats = Array.from({ length: 50 }, (_, index) => follow(`v${index}`));
    const news = chats.map((chat) => chat.next(LONG));
    for (let index = 0; index < 50; index++) database.add(HOME, `v${index}`, index);
    expect((await Promise.all(news)).map(dataOf)).toEqual(chats.map((_, index) => [index]));
    expect(Math.max(...database.questions.map(({ visitors }) => visitors.length))).toBe(50);
    expect(database.questions.length).toBeLessThan(10);
    for (const chat of chats) chat.close();
  });

  it("never mixes two businesses, even with the same visitor", async () => {
    const { database, follow } = start();
    const [home, dental] = [follow("v1", HOME), follow("v1", DENTAL)];
    const [first, second] = [home.next(LONG), dental.next(30)];
    database.add(HOME, "v1", "only for home");
    expect(dataOf(await first)).toEqual(["only for home"]);
    expect(await second).toEqual([]);
    home.close();
    dental.close();
  });

  it("gives everything once and in order, also what came while nobody asked", async () => {
    const { database, follow } = start({ limit: 2 });
    const chat = follow("v1");
    const received: unknown[] = [];
    for (let round = 0; round < 3; round++) {
      database.add(HOME, "v1", `${round}a`);
      const news = chat.next(LONG);
      database.add(HOME, "v1", `${round}b`);
      received.push(...dataOf(await news));
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    for (let last = await chat.next(20); last.length > 0; last = await chat.next(20)) received.push(...dataOf(last));
    expect(received).toEqual(["0a", "0b", "1a", "1b", "2a", "2b"]);
    chat.close();
  });

  it("stops asking when the last chat closes, ends its wait, and starts again with the next one", async () => {
    const { database, follow } = start();
    const [one, two] = [follow("v1"), follow("v2")];
    const waits = [one.next(LONG), two.next(LONG)];
    await new Promise((resolve) => setTimeout(resolve, 10));
    one.close();
    two.close();
    expect(await Promise.all(waits)).toEqual([[], []]);
    expect(await one.next(LONG)).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const asked = database.questions.length;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(database.questions.length).toBe(asked);

    const three = follow("v3");
    database.add(HOME, "v3", "hello");
    expect(dataOf(await three.next(LONG))).toEqual(["hello"]);
    three.close();
  });

  it("goes on after a short failure, and closes the connections after a long one", async () => {
    const { database, follow } = start();
    const chat = follow("v1");
    database.isDown = true;
    const news = chat.next(LONG);
    setTimeout(() => {
      database.isDown = false;
      database.add(HOME, "v1", "after the failure");
    }, 2);
    expect(dataOf(await news)).toEqual(["after the failure"]);

    database.isDown = true;
    await expect(chat.next(LONG)).rejects.toThrow("the database does not answer");
    chat.close();
  });
});
