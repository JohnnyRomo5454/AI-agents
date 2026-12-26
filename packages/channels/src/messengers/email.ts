import { AppError, type Clock, type Messenger, type TextMessage } from "@ai-agents/contracts";
import { z } from "zod";
import { postTo, refusal } from "../http.ts";
import { fit } from "./fit.ts";

/**
 * Email through Resend. Read on 2026-12-26: https://resend.com/docs/api-reference/emails/send-email, with the key that
 * makes a repeated request one email for 24 hours, and https://resend.com/docs/api-reference/errors.
 *
 * Plain text on purpose: what a caller said can never become a link with another name or an image.
 */

const MAX_KEY = 256;
const MAX_SUBJECT = 200;
/** The same request is still being sent, or the account is asked for too much: both pass by waiting. */
const LATER = new Set(["concurrent_idempotent_requests", "resource_locked", "rate_limit_exceeded"]);

export interface EmailMessengerOptions {
  apiKey: string;
  /** "Bright Home <calls@bright-home.test>". Its domain has to be verified in Resend. */
  from: string;
  clock: Clock;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class EmailMessenger implements Messenger {
  readonly name = "email";
  readonly #options: EmailMessengerOptions;

  constructor(options: EmailMessengerOptions) {
    this.#options = options;
  }

  async send({ to, subject = "", text, idempotencyKey }: TextMessage): Promise<{ externalId: string }> {
    const { apiKey, from, clock, fetch: request = fetch, timeoutMs = 10_000 } = this.#options;
    const answer = await postTo({
      url: "https://api.resend.com/emails",
      headers: { authorization: `Bearer ${apiKey}`, "idempotency-key": idempotencyKey.slice(0, MAX_KEY) },
      // A line break in the subject of an email starts another header.
      body: { from, to: [to], subject: fit(subject.replace(/\s+/g, " ").trim(), MAX_SUBJECT), text },
      fetch: request,
      timeoutMs,
      now: clock.now(),
    }).catch((error: unknown) => {
      // The key makes it safe to send again what nobody knows whether it arrived.
      if (error instanceof AppError && error.code === "timeout") throw new AppError("timeout", error.message, { retryable: true });
      throw error;
    });
    const sent = z.object({ id: z.string() }).safeParse(answer.body);
    if (answer.status < 300 && sent.success) return { externalId: sent.data.id };
    const name = z.object({ name: z.string() }).safeParse(answer.body);
    if (name.success && LATER.has(name.data.name)) throw new AppError("rate_limited", "Resend asks to wait");
    if (answer.status === 403) throw new AppError("forbidden", "Resend does not let us send it: look at the domain and the plan of the account");
    if (answer.status < 300) throw new AppError("timeout", "Resend accepted the email and gave no id", { retryable: true });
    throw refusal(answer.status, "");
  }
}
