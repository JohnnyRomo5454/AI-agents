/* Runs the code of the workflow's Code node, with what n8n gives it, against real deliveries of this project. */
import { sendWebhook } from "@ai-agents/connectors";
import { ManualClock } from "@ai-agents/core";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const flow = JSON.parse(readFileSync(join(import.meta.dirname, "../receive-signed-webhook.json"), "utf8")) as { nodes: { name: string; parameters: { jsCode?: string } }[] };
const code = flow.nodes.find(({ name }) => name === "Verify the signature")?.parameters.jsCode ?? "";

interface Delivery {
  headers: Record<string, string>;
  body: string;
}

async function delivery(secret: string, at: Date = new Date()): Promise<Delivery> {
  let sent: Delivery = { headers: {}, body: "" };
  await sendWebhook({ url: "https://n8n.bright-home.test/webhook/ai-agents/events", secret }, { event: "document.approved", id: "one/d1" }, "one/d1", {
    clock: new ManualClock(at.toISOString()),
    fetch: async (_, { headers, body }) => {
      sent = { headers: headers ?? {}, body: body ?? "" };
      return new Response("{}");
    },
  });
  return sent;
}

type Result = [{ json: { status: number; ok: boolean; isRepeat?: boolean; event?: unknown } }];

function workflow(secret: string | undefined) {
  const memory = {};
  // The file is part of this repository: it is our own code that runs here.
  const AsyncFunction = (Object.getPrototypeOf(async () => undefined) as { constructor: new (...parameters: string[]) => (...values: unknown[]) => Promise<Result> }).constructor;
  const node = new AsyncFunction("require", "$env", "$input", "$getWorkflowStaticData", code);
  return async ({ headers, body }: Delivery) => {
    const [first] = await node.call(
      { helpers: { getBinaryDataBuffer: async () => Buffer.from(body) } },
      createRequire(import.meta.url),
      { AI_AGENTS_WEBHOOK_SECRET: secret },
      { first: () => ({ json: { headers } }) },
      () => memory,
    );
    return first.json;
  };
}

describe("the n8n workflow", () => {
  const SECRET = "an-invented-secret-of-the-webhook";

  it("lets a signed delivery through, and says when it is a repeat", async () => {
    const receive = workflow(SECRET);
    const sent = await delivery(SECRET);
    expect(await receive(sent)).toMatchObject({ status: 200, ok: true, isRepeat: false, event: { event: "document.approved" } });
    expect(await receive(sent)).toMatchObject({ status: 200, isRepeat: true });
  });

  it("refuses another secret, a changed body, an old delivery and a missing secret", async () => {
    const receive = workflow(SECRET);
    const sent = await delivery(SECRET);
    expect(await receive(await delivery("another-secret-of-somebody-else"))).toEqual({ status: 401, ok: false });
    expect(await receive({ ...sent, body: `${sent.body} ` })).toEqual({ status: 401, ok: false });
    expect(await receive(await delivery(SECRET, new Date(Date.now() - 3_600_000)))).toEqual({ status: 401, ok: false });
    expect(await workflow(undefined)(sent)).toEqual({ status: 401, ok: false });
  });
});
