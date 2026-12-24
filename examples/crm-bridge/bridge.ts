/*
 * A minimal server between this repository and AI-automation, which has no HTTP server of its own. It checks the
 * signature of each delivery and passes it to its `lead-capture` module, here over its in-memory CRM and its
 * rule-based AI: swap them for the adapters of a real CRM and a real model.
 */
import { verifyWebhook } from "@ai-agents/connectors";
import { AppError, type Clock } from "@ai-agents/contracts";
import { z } from "zod";
import { createLogger, LeadCapture, MockAi, MockCrm, type BridgeCrm, type Captured } from "./vendor/load.js";

export type { BridgeContact, BridgeCrm, BridgeLead, Captured } from "./vendor/load.js";

const note = z.object({ kind: z.literal("note"), lead_id: z.string(), body: z.string().max(5000), submission_id: z.string() });
const MAX_BODY = 64 * 1024;

export interface Bridge {
  handle: (request: Request) => Promise<Response>;
  crm: BridgeCrm;
  /** What `lead-capture` answered to each lead, in order. */
  captured: Captured[];
}

export function createBridge({ secret, clock }: { secret: string; clock: Clock }): Bridge {
  const now = (): Date => clock.now();
  const crm = new MockCrm({ now });
  const capture = new LeadCapture({ crm, ai: new MockAi(), now, logger: createLogger({ level: "error" }) });
  const captured: Captured[] = [];
  /** Notes already written. A real bridge keeps them in a database. */
  const notes = new Set<string>();

  const handle = async (request: Request): Promise<Response> => {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const body = await request.text();
    if (body.length > MAX_BODY) return new Response(null, { status: 413 });
    try {
      verifyWebhook({ body, header: (name) => request.headers.get(name), secret, clock });
    } catch (error) {
      if (error instanceof AppError) return Response.json({ status: "refused" }, { status: 401 });
      throw error;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      return Response.json({ status: "rejected", reason: "not_json" }, { status: 422 });
    }
    const added = note.safeParse(payload);
    if (added.success) {
      if (!notes.has(added.data.submission_id)) {
        await crm.createNote({ target: { type: "lead", id: added.data.lead_id }, body: added.data.body });
        notes.add(added.data.submission_id);
      }
      return Response.json({ status: "noted" });
    }
    const result = await capture.captureWebForm(payload);
    captured.push(result);
    return Response.json(result, { status: result.status === "rejected" ? 422 : 200 });
  };
  return { handle, crm, captured };
}
