import { readFile } from "node:fs/promises";
import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { DataPointType, MeterProvider, MetricReader, type ResourceMetrics } from "@opentelemetry/sdk-metrics";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "@ai-agents/contracts";
import { createWorld } from "./world.ts";

/** Keeps the numbers until the test asks for them. */
class Asked extends MetricReader {
  protected onShutdown = async (): Promise<void> => undefined;
  protected onForceFlush = async (): Promise<void> => undefined;
}

const manager = new AsyncLocalStorageContextManager().enable();
beforeAll(() => void context.setGlobalContextManager(manager));
afterAll(() => context.disable());

async function measuredWorld() {
  const reader = new Asked();
  const spans = new InMemorySpanExporter();
  const meters = new MeterProvider({ readers: [reader] });
  const tracing = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter: spans })] });
  const world = await createWorld({}, undefined, { telemetry: { meter: meters.getMeter("test"), tracer: tracing.getTracer("test") } });
  world.assembly.instruments.observe(
    () => world.runtime.storage.operations(10 * 60_000),
    (error) => {
      throw error;
    },
  );
  const read = async (): Promise<ResourceMetrics> => (await reader.collect()).resourceMetrics;
  /** The points of one number, with their labels. */
  const points = async (name: string): Promise<{ labels: Record<string, unknown>; value: number }[]> =>
    (await read()).scopeMetrics
      .flatMap(({ metrics }) => metrics)
      .filter((metric) => metric.descriptor.name === name)
      .flatMap((metric) =>
        metric.dataPointType === DataPointType.HISTOGRAM
          ? metric.dataPoints.map(({ attributes, value }) => ({ labels: attributes, value: value.count }))
          : metric.dataPoints.map(({ attributes, value }) => ({ labels: attributes, value: Number(value) })),
      );
  return { world, points, spans: () => spans.getFinishedSpans(), read };
}

describe("what the server says about itself", () => {
  it("measures requests, jobs and the model, and links a call to its job", async () => {
    const { world, points, spans, read } = await measuredWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", "How much is the oven cleaning? My phone is 555-0142");
    await world.run();

    expect(await points("ai_agents.job.duration")).toEqual(
      expect.arrayContaining([expect.objectContaining({ labels: { type: "answer", outcome: "ok" } }), expect.objectContaining({ labels: { type: "send", outcome: "ok" } })]),
    );
    expect((await points("ai_agents.model.duration"))[0]?.labels).toEqual({ model_provider: "mock", outcome: "ok" });
    expect((await points("ai_agents.http.duration")).map(({ labels }) => labels.route)).toContain("/v1/widget/messages");

    const answer = spans().find(({ name }) => name === "job answer");
    expect(answer?.attributes).toMatchObject({ tenant_id: world.tenantId, "job.type": "answer" });
    const call = spans().find(({ name }) => name === "model");
    expect(call?.parentSpanContext?.spanId).toBe(answer?.spanContext().spanId);
    // Nothing of what the customer wrote goes out.
    const everything = JSON.stringify([await read(), spans().map(({ name, attributes }) => ({ name, attributes }))]);
    expect(everything).not.toContain("555-0142");
    expect(everything).not.toContain("oven");
  });

  it("says that the model fails, and that its job did not end", async () => {
    const { world, points } = await measuredWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", "Hello");
    world.model.before = async () => {
      throw new AppError("unavailable", "The provider is down");
    };
    await world.run();
    expect((await points("ai_agents.model.duration")).map(({ labels }) => labels.outcome)).toContain("error");
  });

  it("counts what waits: jobs, dead ones, conversations without a person and the money of the day", async () => {
    const { world, points } = await measuredWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", "I want to talk to a person");
    world.clock.advance(world.runtime.settings.debounceMs + 40_000);
    expect(await points("ai_agents.jobs.due")).toEqual([{ labels: {}, value: 1 }]);
    expect((await points("ai_agents.jobs.oldest_due_age"))[0]?.value).toBe(40);
    await world.worker.runDue();
    await world.runtime.storage.forTenant(world.tenantId, (store) => store.jobs.enqueue({ type: "nobody-handles-this", payload: null }));
    const broken = world.assembly.createWorker();
    broken.on("nobody-handles-this", async () => {
      throw new AppError("invalid_input", "It can never work");
    });
    await broken.runDue();

    expect(await points("ai_agents.conversations.unattended")).toEqual([{ labels: {}, value: 0 }]);
    world.clock.advance(10 * 60_000 + 1);
    expect(await points("ai_agents.conversations.unattended")).toEqual([{ labels: {}, value: 1 }]);
    expect(await points("ai_agents.jobs.dead")).toEqual([{ labels: {}, value: 1 }]);
    const budget = await points("ai_agents.budget.used_ratio");
    expect(budget.map(({ labels }) => labels.tenant_id)).toContain(world.tenantId);
  });

  it("does nothing until somebody asks for it", () => {
    // No provider is registered in this process: what the program records goes nowhere.
    expect(trace.getTracer("ai-agents").startSpan("x").isRecording()).toBe(false);
  });
});

describe("the alerts and the dashboard", () => {
  it("only ask for numbers that the server sends, with the names that Prometheus gives them", async () => {
    const { world, read } = await measuredWorld();
    const visitor = await world.visitor();
    await visitor.say("m1", "Hello");
    await world.run();
    // How the exporter of the collector writes the names: dots become underscores and seconds are said.
    const sent = new Set(
      (await read()).scopeMetrics.flatMap(({ metrics }) =>
        metrics.flatMap(({ descriptor, dataPointType }) => {
          const name = descriptor.name.replaceAll(".", "_") + (descriptor.unit === "s" ? "_seconds" : "");
          return dataPointType === DataPointType.HISTOGRAM ? [`${name}_bucket`, `${name}_count`, `${name}_sum`] : [name];
        }),
      ),
    );
    for (const file of ["alerts.yml", "dashboard.json"]) {
      const asked = [...new Set((await readFile(new URL(`../../../deploy/monitoring/${file}`, import.meta.url), "utf8")).match(/ai_agents_\w+/g))];
      expect(asked.length).toBeGreaterThan(5);
      expect(asked.filter((name) => !sent.has(name))).toEqual([]);
    }
  });
});
