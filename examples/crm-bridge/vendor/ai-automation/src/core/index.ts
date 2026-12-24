/*
 * Not a copy. The barrel of AI-automation also brings every CRM, AI and messaging adapter of that repository;
 * this one exports only what `lead-capture` imports from it. REPLIED_AT_FIELD comes from
 * src/core/messaging/conversation.ts at the same commit.
 */
export * from "./ai/types.ts";
export * from "./crm/types.ts";
export * from "./utils/logger.ts";
export * from "./utils/queue.ts";
export * from "./utils/timeout.ts";
export { fold } from "./ai/text.ts";
export { normalizeEmail, normalizePhone } from "./crm/normalize.ts";
export const REPLIED_AT_FIELD = "lead_replied_at";
