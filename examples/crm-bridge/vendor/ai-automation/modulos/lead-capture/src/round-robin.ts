import { readFile, rename, writeFile } from "node:fs/promises";
import type { CrmAdapter, Logger, User } from "../../../src/core/index.ts";
import type { LeadCaptureConfig } from "./config.ts";

export interface AssignmentState {
  lastUserId: string | null;
}

/** Where the turn is remembered between runs. Implement it over a database or a KV store if you have one. */
export interface AssignmentStore {
  load(): Promise<AssignmentState>;
  save(state: AssignmentState): Promise<void>;
}

export class MemoryAssignmentStore implements AssignmentStore {
  #state: AssignmentState = { lastUserId: null };

  async load(): Promise<AssignmentState> {
    return { ...this.#state };
  }

  async save(state: AssignmentState): Promise<void> {
    this.#state = { ...state };
  }
}

/** Keeps the turn in a small JSON file. For a single process. */
export class FileAssignmentStore implements AssignmentStore {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  async load(): Promise<AssignmentState> {
    let text: string;
    try {
      text = await readFile(this.#path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { lastUserId: null };
      throw error;
    }
    const data = JSON.parse(text) as Partial<AssignmentState> | null;
    return { lastUserId: typeof data?.lastUserId === "string" ? data.lastUserId : null };
  }

  async save(state: AssignmentState): Promise<void> {
    // Write and rename, so a crash never leaves half a file.
    const temporary = `${this.#path}.tmp`;
    await writeFile(temporary, `${JSON.stringify(state)}\n`);
    await rename(temporary, this.#path);
  }
}

/** Gives each new lead to the next active user. */
export class RoundRobin {
  readonly #crm: CrmAdapter;
  readonly #store: AssignmentStore;
  readonly #config: LeadCaptureConfig["assignment"];
  readonly #logger: Logger;

  constructor(crm: CrmAdapter, store: AssignmentStore, config: LeadCaptureConfig["assignment"], logger: Logger) {
    this.#crm = crm;
    this.#store = store;
    this.#config = config;
    this.#logger = logger;
  }

  /** Returns undefined when nobody can take the lead. */
  async next(): Promise<User | undefined> {
    const { roles, userIds } = this.#config;
    const users = (await this.#crm.listUsers({ active: true }))
      .filter((user) => user.active && roles.includes(user.role))
      .filter((user) => userIds.length === 0 || userIds.includes(user.id))
      .sort((a, b) => (a.id < b.id ? -1 : 1));

    // Users are in a fixed order, so the turn survives people joining, leaving or going on vacation.
    const lastUserId = await this.#lastUserId();
    const user = users.find((candidate) => lastUserId !== null && candidate.id > lastUserId) ?? users[0];
    if (user) await this.#remember(user.id);
    return user;
  }

  // A broken store makes the turns less fair. It must never cost a lead.
  async #lastUserId(): Promise<string | null> {
    try {
      return (await this.#store.load()).lastUserId;
    } catch (error) {
      this.#logger.warn("Could not read the assignment turn, starting over", { error });
      return null;
    }
  }

  async #remember(lastUserId: string): Promise<void> {
    try {
      await this.#store.save({ lastUserId });
    } catch (error) {
      this.#logger.warn("Could not save the assignment turn", { error });
    }
  }
}
