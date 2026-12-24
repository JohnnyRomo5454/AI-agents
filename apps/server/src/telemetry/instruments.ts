/*
 * What the server says about itself. It goes through the API of OpenTelemetry, which does nothing until somebody
 * registers where to send it (start.ts). No attribute ever has a phone, an email or what somebody wrote.
 */
import type { Clock, Job, ModelEvent, ModelProvider, ModelRequest } from "@ai-agents/contracts";
import type { Operations } from "@ai-agents/storage";
import { context, metrics, SpanStatusCode, trace, type Attributes, type Meter, type Tracer } from "@opentelemetry/api";

export interface Telemetry {
  meter: Meter;
  tracer: Tracer;
}

export const globalTelemetry = (): Telemetry => ({ meter: metrics.getMeter("ai-agents"), tracer: trace.getTracer("ai-agents") });

/** For requests of milliseconds and jobs that wait for a model for a minute. */
const SECONDS = [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 4, 8, 15, 30, 60, 120];

export interface Instruments {
  request: (method: string, route: string, status: number, ms: number) => void;
  /** Around a job: its duration and how it ended, with a span that has its ids. */
  job: (job: Job, work: () => Promise<void>) => Promise<void>;
  model: (provider: ModelProvider) => ModelProvider;
  /** Numbers that are read from the database each time they are sent. */
  observe: (read: () => Promise<Operations>, onError: (error: unknown) => void) => void;
}

export function instruments({ meter, tracer }: Telemetry, clock: Clock): Instruments {
  const histogram = (name: string, description: string) => meter.createHistogram(name, { unit: "s", description, advice: { explicitBucketBoundaries: SECONDS } });
  const requests = histogram("ai_agents.http.duration", "Requests to the server");
  const jobs = histogram("ai_agents.job.duration", "Jobs of the workers, by type and by how they ended");
  const models = histogram("ai_agents.model.duration", "Calls to the language model, by how they ended");
  const now = (): number => clock.now().getTime();
  const seconds = (from: number): number => (now() - from) / 1000;

  return {
    request: (method, route, status, ms) => requests.record(ms / 1000, { method, route, status }),

    job: (job, work) => {
      const attributes: Attributes = { "job.id": job.id, "job.type": job.type, tenant_id: job.tenantId, ...(job.conversationId === undefined ? {} : { conversation_id: job.conversationId }) };
      return tracer.startActiveSpan(`job ${job.type}`, { attributes }, async (span) => {
        const from = now();
        let outcome = "ok";
        try {
          await work();
        } catch (error) {
          outcome = "error";
          span.setStatus({ code: SpanStatusCode.ERROR });
          throw error;
        } finally {
          jobs.record(seconds(from), { type: job.type, outcome });
          span.end();
        }
      });
    },

    model: (provider) => ({
      name: provider.name,
      stream: async function* (request: ModelRequest, signal: AbortSignal): AsyncGenerator<ModelEvent> {
        // Inside the span of the job that asks.
        const span = tracer.startSpan("model", { attributes: { model_provider: provider.name } }, context.active());
        const from = now();
        // Who asks can stop listening before the end.
        let outcome = "cancelled";
        try {
          for await (const event of provider.stream(request, signal)) {
            // Before giving it: after the last event nobody may ask for more.
            if (event.type === "done") {
              outcome = "ok";
              span.setAttributes({ model: event.model, input_tokens: event.usage.inputTokens, output_tokens: event.usage.outputTokens });
            }
            yield event;
          }
        } catch (error) {
          if (!signal.aborted) {
            outcome = "error";
            span.setStatus({ code: SpanStatusCode.ERROR });
          }
          throw error;
        } finally {
          models.record(seconds(from), { model_provider: provider.name, outcome });
          span.end();
        }
      },
    }),

    observe: (read, onError) => {
      const dead = meter.createObservableGauge("ai_agents.jobs.dead", { description: "Jobs that failed for good and nobody tried again" });
      const due = meter.createObservableGauge("ai_agents.jobs.due", { description: "Jobs that could run now and wait" });
      const oldest = meter.createObservableGauge("ai_agents.jobs.oldest_due_age", { unit: "s", description: "How long the one that waits longest has waited" });
      const unattended = meter.createObservableGauge("ai_agents.conversations.unattended", { description: "Conversations that wait for a person for too long" });
      const budget = meter.createObservableGauge("ai_agents.budget.used_ratio", { description: "Share of the daily budget that each business has spent today" });
      meter.addBatchObservableCallback(
        async (result) => {
          try {
            const seen = await read();
            result.observe(dead, seen.deadJobs);
            result.observe(due, seen.dueJobs);
            result.observe(oldest, seen.oldestDueSeconds);
            result.observe(unattended, seen.tenants.reduce((sum, tenant) => sum + tenant.unattended, 0));
            for (const { tenantId, budgetUsed } of seen.tenants) result.observe(budget, budgetUsed, { tenant_id: tenantId });
          } catch (error) {
            onError(error);
          }
        },
        [dead, due, oldest, unattended, budget],
      );
    },
  };
}
