/** The whole way: the real programs with a collector to send to. Apart, because it registers for the whole process. */
import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { readConfig, start } from "../src/index.ts";

describe("with a collector", () => {
  it("sends the numbers and the traces over OTLP, and the last ones when it stops", async () => {
    const received = new Map<string, string>();
    const collector = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk: Buffer) => (body += chunk.toString()));
      request.on("end", () => {
        received.set(request.url ?? "", (received.get(request.url ?? "") ?? "") + body);
        response.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    });
    collector.listen(0);
    await once(collector, "listening");
    const endpoint = `http://localhost:${String((collector.address() as AddressInfo).port)}`;

    const running = await start(readConfig({ PORT: "0", LOG_LEVEL: "error", OTEL_EXPORTER_OTLP_ENDPOINT: endpoint }));
    try {
      const { url = "", demo } = running;
      const post = (path: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${url}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
      const session = (await (await post("/v1/widget/session", { key: demo?.widgetKey }, { origin: url })).json()) as { token: string };
      const headers = { authorization: `Bearer ${session.token}` };
      await post("/v1/widget/messages", { id: "m1", text: "How much is the oven cleaning?" }, headers);
      await expect.poll(async () => (await (await fetch(`${url}/v1/widget/conversation`, { headers })).text()).includes("$38"), { timeout: 20_000, interval: 200 }).toBe(true);
    } finally {
      await running.stop();
      collector.close();
    }
    const metrics = received.get("/v1/metrics") ?? "";
    for (const name of ["ai_agents.job.duration", "ai_agents.model.duration", "ai_agents.http.duration", "ai_agents.jobs.due", "ai_agents.budget.used_ratio"]) expect(metrics).toContain(name);
    expect(received.get("/v1/traces")).toContain("job answer");
    expect(metrics).toContain("ai-agents-all");
  }, 60_000);
});
