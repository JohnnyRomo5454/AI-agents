/*
 * A Google service account: a robot with an email of its own, that a business invites to its calendar or to one
 * spreadsheet as it would invite a person. It reaches only what was shared with it, there is no consent screen nor
 * review of an app, and the business takes it away by removing that email.
 *
 * https://developers.google.com/identity/protocols/oauth2/service-account (HTTP/REST), read on 2026-12-26.
 */
import { createPrivateKey, createSign } from "node:crypto";
import { AppError, type Clock, type TenantId } from "@ai-agents/contracts";
import { z } from "zod";
import { exchange, refusalOf, type CallOptions } from "../http/request.ts";
import type { AccessSession } from "./session.ts";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_SCOPES = ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/spreadsheets"] as const;
/** The longest that Google accepts. */
const ASSERTION_SECONDS = 3600;
/** Renewed a bit before it ends, so that it does not end on the way. */
const EARLY_MS = 60_000;

export interface ServiceAccountKey {
  /** The email to invite. */
  email: string;
  privateKey: string;
  keyId?: string;
}

const fileSchema = z.object({ type: z.literal("service_account"), client_email: z.email(), private_key: z.string().min(1), private_key_id: z.string().optional() });

/** The file that Google gives when a key is created. What is wrong is said without its content. */
export function readServiceAccount(text: string): ServiceAccountKey {
  const wrong = (reason: string): AppError => new AppError("invalid_input", `The key of the Google service account is not valid: ${reason}`);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw wrong("it is not JSON. It has to be the file that Google gave, as it came");
  }
  const parsed = fileSchema.safeParse(value);
  if (!parsed.success) throw wrong(`look at ${parsed.error.issues.map(({ path }) => path.join(".") || "the whole file").join(", ")}`);
  const { client_email: email, private_key: privateKey, private_key_id: keyId } = parsed.data;
  try {
    if (createPrivateKey(privateKey).asymmetricKeyType !== "rsa") throw new Error("another kind");
  } catch {
    throw wrong("the private key cannot be read");
  }
  return { email, privateKey, ...(keyId === undefined ? {} : { keyId }) };
}

export interface ServiceAccountOptions extends CallOptions {
  key: ServiceAccountKey;
  scopes?: readonly string[];
  clock: Clock;
}

const base64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");

export class ServiceAccount implements AccessSession {
  readonly #options: ServiceAccountOptions;
  #token: { value: string; until: number } | undefined;
  /** Several calls that need it at once ask for one. */
  #asking: Promise<string> | undefined;

  constructor(options: ServiceAccountOptions) {
    this.#options = options;
  }

  async use<T>(_: TenantId, work: (accessToken: string) => Promise<T>): Promise<T> {
    const token = await this.#access();
    try {
      return await work(token);
    } catch (error) {
      if (!(error instanceof AppError && error.code === "unauthorized")) throw error;
      if (this.#token?.value === token) this.#token = undefined;
      return work(await this.#access());
    }
  }

  async #access(): Promise<string> {
    if (this.#token !== undefined && this.#token.until > this.#options.clock.now().getTime()) return this.#token.value;
    return (this.#asking ??= this.#ask().finally(() => (this.#asking = undefined)));
  }

  async #ask(): Promise<string> {
    const { key, scopes = GOOGLE_SCOPES, clock } = this.#options;
    const now = clock.now().getTime();
    const issuedAt = Math.floor(now / 1000);
    const unsigned = `${base64({ alg: "RS256", typ: "JWT", ...(key.keyId === undefined ? {} : { kid: key.keyId }) })}.${base64({ iss: key.email, scope: scopes.join(" "), aud: TOKEN_URL, iat: issuedAt, exp: issuedAt + ASSERTION_SECONDS })}`;
    const assertion = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(key.privateKey, "base64url")}`;
    const answer = await exchange(
      { method: "POST", url: TOKEN_URL, headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString() },
      this.#options,
    );
    // `invalid_grant`: the key was deleted, or the clock of this server is wrong. Asking again changes nothing.
    if (answer.status === 400 || answer.status === 401) throw new AppError("unauthorized", "Google does not take the key of the service account: it was deleted, or the clock of this server is wrong");
    if (!answer.ok) throw refusalOf(answer);
    const { access_token: value, expires_in: seconds } = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() }).parse(answer.body);
    this.#token = { value, until: now + seconds * 1000 - EARLY_MS };
    return value;
  }
}
