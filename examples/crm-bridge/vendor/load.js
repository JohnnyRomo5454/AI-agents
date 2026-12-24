/*
 * The door to the copy. It is JavaScript with its own types beside it, so the type checker of this repository
 * reads the types and not the code of the other one, which has its own checks there.
 */
export { LeadCapture } from "./ai-automation/modulos/lead-capture/src/index.ts";
export { MockAi } from "./ai-automation/src/core/ai/mock.ts";
export { MockCrm } from "./ai-automation/src/core/crm/mock.ts";
export { createLogger } from "./ai-automation/src/core/utils/logger.ts";
