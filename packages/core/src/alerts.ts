import type { AppError, Clock, TenantId, Timestamp } from "@ai-agents/contracts";
import { systemClock } from "./clock.ts";
import { toAppError } from "./errors.ts";
import type { Logger } from "./logger.ts";

export type AlertLevel = "info" | "warning" | "critical";

export interface Alert {
  level: AlertLevel;
  title: string;
  message: string;
  /** Absent only when the alert is about the platform itself. */
  tenantId?: TenantId;
  /** User ids or addresses the alert is for. Empty or missing means the channel's default audience. */
  recipients?: string[];
  context?: Record<string, unknown>;
}

export interface SentAlert extends Alert {
  at: Timestamp;
}

/** Where alerts go: Slack, email, SMS... */
export interface AlertChannel {
  readonly name: string;
  send(alert: SentAlert): Promise<void>;
}

/** Keeps alerts in memory. For tests and demos. */
export class MockAlertChannel implements AlertChannel {
  readonly name: string;
  readonly sent: SentAlert[] = [];

  constructor(name = "mock") {
    this.name = name;
  }

  async send(alert: SentAlert): Promise<void> {
    this.sent.push(structuredClone(alert));
  }
}

export interface AlertResult {
  delivered: string[];
  failed: { channel: string; error: AppError }[];
}

/** Sends each alert to every channel. One broken channel never blocks the others or the caller. */
export class Alerts {
  readonly #channels: readonly AlertChannel[];
  readonly #clock: Clock;
  readonly #logger: Logger | undefined;

  constructor(options: { channels: readonly AlertChannel[]; clock?: Clock; logger?: Logger }) {
    this.#channels = options.channels;
    this.#clock = options.clock ?? systemClock;
    this.#logger = options.logger;
  }

  async send(alert: Alert): Promise<AlertResult> {
    const sent: SentAlert = { ...alert, at: this.#clock.now().toISOString() };
    const result: AlertResult = { delivered: [], failed: [] };
    await Promise.all(
      this.#channels.map(async (channel) => {
        try {
          await channel.send(sent);
          result.delivered.push(channel.name);
        } catch (cause) {
          const error = toAppError(cause);
          result.failed.push({ channel: channel.name, error });
          this.#logger?.error("Alert channel failed", {
            tenantId: alert.tenantId,
            channel: channel.name,
            title: alert.title,
            error,
          });
        }
      }),
    );
    return result;
  }
}
