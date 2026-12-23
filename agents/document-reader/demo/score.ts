/*
 * `npm run documents:score`. What matters most is the last number: documents that were approved with something
 * wrong in them, or that should have waited for a person. It must be zero, also when the model reads badly.
 */
import type { TenantId } from "@ai-agents/contracts";
import { createGuards } from "@ai-agents/guards";
import { scoreSet } from "../testset/score.ts";

const guards = createGuards();
const report = await scoreSet({ tenantId: "bright-home" as TenantId, signalsIn: (text) => guards.signalsIn(text) });
console.log(report.text);
if (report.silentErrors > 0) process.exitCode = 1;
