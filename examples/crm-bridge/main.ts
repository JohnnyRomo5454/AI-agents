/** `CRM_WEBHOOK_SECRET=... npm start --workspace @ai-agents/crm-bridge`, and send leads to http://localhost:8788. */
import { systemClock } from "@ai-agents/core";
import { serve } from "@hono/node-server";
import { createBridge } from "./bridge.ts";

const secret = process.env.CRM_WEBHOOK_SECRET;
if (!secret) throw new Error("Set CRM_WEBHOOK_SECRET to the secret that signs the deliveries");
const port = Number(process.env.PORT ?? 8788);
const bridge = createBridge({ secret, clock: systemClock });
serve({ fetch: bridge.handle, port, hostname: "127.0.0.1" }, () => console.log(`Waiting for leads on http://127.0.0.1:${port}`));
