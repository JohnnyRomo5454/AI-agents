/** The live connections of this process: how many are open, and what is new for each one. */
import { AppError, type TenantId } from "@ai-agents/contracts";
import type { LiveEvent, PostgresStorage } from "@ai-agents/storage";

/** How many are open now. In memory: what they use up belongs to this process. */
export class OpenStreams {
  readonly #open = new Map<string, number>();

  /** Counts one more under every key, or none when one of them is full. Returns how to stop counting it. */
  open(places: readonly { key: string; max: number }[]): () => void {
    if (places.some(({ key, max }) => (this.#open.get(key) ?? 0) >= max)) throw new AppError("rate_limited", "Too many live connections are open");
    for (const { key } of places) this.#open.set(key, (this.#open.get(key) ?? 0) + 1);
    return () => {
      for (const { key } of places) {
        const left = (this.#open.get(key) ?? 0) - 1;
        if (left > 0) this.#open.set(key, left);
        else this.#open.delete(key);
      }
    };
  }
}

export interface Follower {
  /** What is new, in order, or nothing when `waitMs` go by or the chat closes. One question at a time. */
  next(waitMs: number): Promise<LiveEvent[]>;
  /** Ends a wait at once, and stops asking for this visitor. */
  close(): void;
}

interface Visitor {
  channelUserId: string;
  agentId: string;
  /** The last number that it received. */
  after: number;
}

interface Chat extends Visitor {
  waiting?: { give: (events: LiveEvent[]) => void; fail: (error: unknown) => void };
}

export interface NewsOptions {
  storage: Pick<PostgresStorage, "forServer">;
  /** Between one question and the next one, for each business. */
  pollMs: number;
  /** Events of one visitor in one answer. */
  limit?: number;
}

/** After these in a row, the connections close and the chats open them again: another process may do better. */
const FAILURES = 5;

/**
 * What is new for the open chats. The database is asked once for all the chats of a business, and not once for each
 * one: with many customers at the same time, those questions were most of its work.
 */
export class News {
  readonly #options: Required<NewsOptions>;
  readonly #chats = new Map<TenantId, Set<Chat>>();

  constructor(options: NewsOptions) {
    this.#options = { limit: 100, ...options };
  }

  follow(tenantId: TenantId, visitor: Visitor): Follower {
    const chat: Chat = { ...visitor };
    let chats = this.#chats.get(tenantId);
    if (chats) chats.add(chat);
    else {
      chats = new Set([chat]);
      this.#chats.set(tenantId, chats);
      void this.#ask(tenantId, chats);
    }
    const open = chats;
    return {
      next: (waitMs) =>
        new Promise((resolve, reject) => {
          if (!open.has(chat)) return resolve([]);
          const answer = <T>(settle: (value: T) => void) => {
            return (value: T): void => {
              clearTimeout(timer);
              delete chat.waiting;
              settle(value);
            };
          };
          const give = answer(resolve);
          const timer = setTimeout(give, waitMs, []);
          chat.waiting = { give, fail: answer(reject) };
        }),
      close: () => {
        open.delete(chat);
        chat.waiting?.give([]);
      },
    };
  }

  /** Asks while there are chats open. The first one that comes after that starts it again. */
  async #ask(tenantId: TenantId, chats: Set<Chat>): Promise<void> {
    const { storage, pollMs, limit } = this.#options;
    let failures = 0;
    while (chats.size > 0) {
      // Who is still receiving the last ones, on a slow connection, is not asked for.
      const asking = [...chats].filter(({ waiting }) => waiting !== undefined);
      try {
        const news = asking.length === 0 ? [] : await storage.forServer(tenantId, (_, server) => server.events.afterEach(asking, limit));
        failures = 0;
        for (const [index, chat] of asking.entries()) {
          const events = news[index] ?? [];
          const last = events.at(-1);
          // Whoever stopped waiting in the meantime gets them the next time.
          if (last === undefined || chat.waiting === undefined) continue;
          chat.after = last.seq;
          chat.waiting.give(events);
        }
      } catch (error) {
        if (++failures >= FAILURES) for (const { waiting } of asking) waiting?.fail(error);
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
    this.#chats.delete(tenantId);
  }
}
