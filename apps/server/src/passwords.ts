/** The passwords that the server makes: for whoever is added to a team, and for whoever forgot theirs. */
import { AppError, type TenantId } from "@ai-agents/contracts";
import type { Runtime } from "./runtime.ts";
import { hashPassword, type TokenSource } from "./secrets.ts";

export const newPassword = (token: TokenSource): string => token().replace(/\W/g, "").slice(0, 16);

/** It is returned once and not saved anywhere: only its hash is. The sessions of that person end. */
export async function replacePassword(runtime: Runtime, tenantId: TenantId, who: { id: string } | { email: string }): Promise<string> {
  const password = newPassword(runtime.token);
  const passwordHash = await hashPassword(password);
  await runtime.storage.forServer(tenantId, async (_, { users }) => {
    const user = "id" in who ? (await users.list()).find(({ id }) => id === who.id) : await users.byEmail(who.email);
    if (user === undefined || user === null) throw new AppError("not_found", "There is no such person in the team");
    await users.setPassword(user.id, passwordHash);
  });
  return password;
}
