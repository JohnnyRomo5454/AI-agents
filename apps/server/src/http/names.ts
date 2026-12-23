/** What the panel calls who did something: the name of the person, never an id. */
import type { ServerStore } from "@ai-agents/storage";

export async function namesOf(server: ServerStore): Promise<ReadonlyMap<string, string>> {
  return new Map((await server.users.list()).map(({ id, name }) => [`user:${id}`, name]));
}

export const nameOfActor = (names: ReadonlyMap<string, string>, actor: string): string =>
  names.get(actor) ?? (actor.startsWith("key:") ? "An integration" : "A former member");
