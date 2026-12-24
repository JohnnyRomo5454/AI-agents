import type { Logger } from "../utils/logger.ts";
import type { CrmEvent, CrmEventHandler, CrmEventMap, CrmEventType } from "./types.ts";

/** Subscriptions of an adapter. It only reports what goes through the adapter. */
export class CrmEvents {
  readonly #handlers = new Map<CrmEventType | "*", Set<CrmEventHandler>>();
  readonly #logger: Logger;
  #count = 0;

  constructor(logger: Logger) {
    this.#logger = logger;
  }

  on(type: CrmEventType | "*", handler: CrmEventHandler<never>): () => void {
    // Wrapped, so the same function can subscribe twice and each subscription is removed on its own.
    const subscription: CrmEventHandler = (event) => handler(event as never);
    const handlers = this.#handlers.get(type) ?? new Set();
    this.#handlers.set(type, handlers.add(subscription));
    return () => void handlers.delete(subscription);
  }

  /** Handlers run one by one and are awaited. A handler that fails is logged; the CRM write stands. */
  async emit<E extends CrmEventType>(type: E, payload: CrmEventMap[E], at: Date): Promise<void> {
    const handlers = [...(this.#handlers.get(type) ?? []), ...(this.#handlers.get("*") ?? [])];
    const event = { id: `event_${++this.#count}`, type, occurredAt: at.toISOString(), ...payload } as CrmEvent;
    for (const handler of handlers) {
      try {
        await handler(structuredClone(event));
      } catch (error) {
        this.#logger.error("Event handler failed", { type, error });
      }
    }
  }
}
