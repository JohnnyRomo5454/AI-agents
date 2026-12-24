import type { TenantId } from "@ai-agents/contracts";

/**
 * The access that a business gave to one of its systems. `work` gets a token that is valid now; if the system
 * answers that it is not, the access is renewed and `work` runs once more. When the business took the access
 * away, the connection is marked for a person to connect it again, and this fails with "unauthorized".
 * So `work` has to be safe to run twice.
 */
export interface AccessSession {
  use<T>(tenantId: TenantId, work: (accessToken: string) => Promise<T>): Promise<T>;
}
