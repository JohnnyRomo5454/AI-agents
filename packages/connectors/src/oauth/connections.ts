/*
 * One place for the access that businesses give by OAuth. Tokens are kept encrypted, only one process renews
 * them at a time, and an access that stops working is marked so a person sees it: it never fails in silence.
 */
import { createHash } from "node:crypto";
import { AppError, type Clock, type Connection, type ConnectionStore, type Coordinator, type TenantId } from "@ai-agents/contracts";
import type { Sealer } from "@ai-agents/core";
import { z } from "zod";
import { withLock } from "../coordinator.ts";
import { exchange, refusalOf, type Answer, type CallOptions } from "../http/request.ts";
import type { OAuthProvider } from "./providers.ts";
import type { AccessSession } from "./session.ts";

export interface ConnectionsOptions extends CallOptions {
  store: ConnectionStore;
  coordinator: Coordinator;
  providers: readonly OAuthProvider[];
  /** Encrypts the tokens, with the key of the environment. */
  sealer: Sealer;
  /** Where the provider sends the person back. It must be registered in the app of each provider. */
  redirectUri: string;
  clock: Clock;
  /** A new random secret, hard to guess. */
  token: () => string;
  sleep: (ms: number) => Promise<void>;
}

export interface ConnectionView {
  provider: string;
  status: Connection["status"] | "disconnected";
  problem?: string;
  since?: string;
}

const tokenSchema = z.object({ access_token: z.string(), refresh_token: z.string().optional(), expires_in: z.coerce.number().positive().default(3600) });
type Tokens = z.infer<typeof tokenSchema>;

/** A token this close to its end is renewed before using it. */
const EARLY_MS = 60_000;
const STATE_MS = 10 * 60_000;
const EXPIRED = "The access was taken away or ran out. Connect it again";

const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");
const about = (tenantId: TenantId, provider: string): string => `${tenantId}/${provider}`;
const notConnected = (): AppError => new AppError("unauthorized", "That system is not connected: a person has to connect it");

export class Connections {
  readonly #options: ConnectionsOptions;

  constructor(options: ConnectionsOptions) {
    this.#options = options;
  }

  /** The providers that this server has an app for. */
  get providers(): readonly string[] {
    return this.#options.providers.map(({ id }) => id);
  }

  /** The address to send the person to. */
  async start(tenantId: TenantId, providerId: string): Promise<{ url: string }> {
    const provider = this.#provider(providerId);
    const { clock, token, store, sealer, redirectUri } = this.#options;
    // The business goes in front, to know where to look when it comes back; only its hash is stored.
    const state = `${Buffer.from(tenantId).toString("base64url")}.${token()}`;
    // RFC 7636: 43 to 128 characters.
    const verifier = provider.pkce ? sha256(`${token()}${token()}`) : undefined;
    await store.addPending(tenantId, sha256(state), {
      provider: provider.id,
      ...(verifier === undefined ? {} : { verifier: sealer.seal({ verifier }, about(tenantId, provider.id)) }),
      expiresAt: new Date(clock.now().getTime() + STATE_MS).toISOString(),
    });
    const url = new URL(provider.authorizeUrl);
    const parameters = {
      response_type: "code",
      client_id: provider.clientId,
      redirect_uri: redirectUri,
      scope: provider.scopes.join(" "),
      state,
      ...(verifier === undefined ? {} : { code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" }),
      ...provider.authorizeParams,
    };
    for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, value);
    return { url: url.href };
  }

  /**
   * With what the provider sent back. `tenantId` is the business of the person who is signed in now: a state made
   * for another one is refused, so nobody can be tricked into connecting their account to a stranger.
   */
  async finish(tenantId: TenantId, { state, code, account }: { state: string; code: string; account?: string }): Promise<{ provider: string }> {
    const { clock, store, sealer, redirectUri } = this.#options;
    const pending = await store.takePending(tenantId, sha256(state));
    if (pending === null || Date.parse(pending.expiresAt) <= clock.now().getTime()) throw new AppError("invalid_input", "That connection was not started here, or took too long. Start it again");
    const provider = this.#provider(pending.provider);
    const verifier = pending.verifier === undefined ? undefined : sealer.open(pending.verifier, about(tenantId, provider.id)).verifier;
    const answer = await this.#post(provider, provider.tokenUrl, { grant_type: "authorization_code", code, redirect_uri: redirectUri, ...(verifier === undefined ? {} : { code_verifier: verifier }) });
    if (!answer.ok) throw refusalOf(answer);
    const tokens = tokenSchema.parse(answer.body);
    if (tokens.refresh_token === undefined) throw new AppError("invalid_input", "The provider gave no way to renew the access. Remove the app from your account and connect it again");
    const refresh = tokens.refresh_token;
    // A renewal of the access of before may be on its way: it must not write over this one.
    await this.#inTurn(tenantId, provider.id, () => this.#save(tenantId, provider.id, tokens, refresh, account));
    return { provider: provider.id };
  }

  async disconnect(tenantId: TenantId, providerId: string): Promise<void> {
    const provider = this.#provider(providerId);
    // In turn with the renewals, or one that was on its way would bring the connection back.
    const refresh = await this.#inTurn(tenantId, provider.id, async () => {
      const connection = await this.#options.store.get(tenantId, provider.id);
      if (connection === null) return undefined;
      await this.#options.store.delete(tenantId, provider.id);
      return this.#options.sealer.open(connection.secrets, about(tenantId, provider.id)).refresh;
    });
    // Already forgotten here: if the provider cannot be told now, the token stops being renewed anyway.
    if (refresh !== undefined) await this.#post(provider, provider.revokeUrl, { token: refresh }).catch(() => undefined);
  }

  /** How each provider of this server is, for the panel. */
  async status(tenantId: TenantId): Promise<ConnectionView[]> {
    const connections = await this.#options.store.list(tenantId);
    return this.providers.map((provider) => {
      const found = connections.find((one) => one.provider === provider);
      if (found === undefined) return { provider, status: "disconnected" };
      return { provider, status: found.status, since: found.updatedAt, ...(found.problem === undefined ? {} : { problem: found.problem }) };
    });
  }

  /** What the business is called over there, such as the company of QuickBooks. */
  async account(tenantId: TenantId, providerId: string): Promise<string> {
    const account = (await this.#options.store.get(tenantId, providerId))?.account;
    if (account === undefined) throw notConnected();
    return account;
  }

  session(providerId: string): AccessSession {
    const provider = this.#provider(providerId);
    return {
      use: async (tenantId, work) => {
        const token = await this.#accessToken(tenantId, provider);
        try {
          return await work(token);
        } catch (error) {
          if (!(error instanceof AppError && error.code === "unauthorized")) throw error;
        }
        // The provider says no to a token that looked good: renew it once, and if it still says no, it is over.
        const renewed = await this.#accessToken(tenantId, provider, token);
        try {
          return await work(renewed);
        } catch (error) {
          // Only if it is still the access that was refused: a person may have connected it again meanwhile.
          if (error instanceof AppError && error.code === "unauthorized") await this.#inTurn(tenantId, provider.id, () => this.#expire(tenantId, provider.id, renewed));
          throw error;
        }
      },
    };
  }

  #provider(id: string): OAuthProvider {
    const provider = this.#options.providers.find((one) => one.id === id);
    if (provider === undefined) throw new AppError("not_found", "There is no connection of that kind here");
    return provider;
  }

  #post(provider: OAuthProvider, url: string, fields: Record<string, string>): Promise<Answer> {
    const basic = provider.clientAuth === "basic";
    const body = new URLSearchParams({ ...fields, ...(basic ? {} : { client_id: provider.clientId, client_secret: provider.clientSecret }) });
    const headers = {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
      ...(basic ? { authorization: `Basic ${Buffer.from(`${provider.clientId}:${provider.clientSecret}`).toString("base64")}` } : {}),
    };
    return exchange({ method: "POST", url, headers, body: body.toString() }, this.#options);
  }

  async #save(tenantId: TenantId, provider: string, tokens: Tokens, refresh: string, account: string | undefined): Promise<void> {
    const { clock, store, sealer } = this.#options;
    const now = clock.now();
    await store.save(tenantId, {
      provider,
      status: "active",
      secrets: sealer.seal({ access: tokens.access_token, refresh }, about(tenantId, provider)),
      ...(account === undefined ? {} : { account }),
      expiresAt: new Date(now.getTime() + tokens.expires_in * 1000).toISOString(),
      updatedAt: now.toISOString(),
    });
  }

  /** One change to a connection at a time, across processes. */
  #inTurn<T>(tenantId: TenantId, provider: string, change: () => Promise<T>): Promise<T> {
    const { coordinator, clock, sleep, token } = this.#options;
    return withLock(coordinator, tenantId, `oauth:${provider}`, change, { holder: token(), clock, sleep });
  }

  /** `refused`: only if the stored access is still that one. */
  async #expire(tenantId: TenantId, provider: string, refused?: string): Promise<void> {
    const { store, sealer, clock } = this.#options;
    const connection = await store.get(tenantId, provider);
    if (connection === null || connection.status === "expired") return;
    if (refused !== undefined && sealer.open(connection.secrets, about(tenantId, provider)).access !== refused) return;
    await store.save(tenantId, { ...connection, status: "expired", problem: EXPIRED, updatedAt: clock.now().toISOString() });
  }

  /** `refused` is a token that the provider did not take: what is stored is renewed unless somebody already did. */
  async #accessToken(tenantId: TenantId, provider: OAuthProvider, refused?: string): Promise<string> {
    const { store, sealer, clock } = this.#options;
    const read = async (): Promise<{ connection: Connection; access: string; refresh: string; isGood: boolean }> => {
      const connection = await store.get(tenantId, provider.id);
      if (connection === null || connection.status === "expired") throw notConnected();
      const { access = "", refresh = "" } = sealer.open(connection.secrets, about(tenantId, provider.id));
      const isGood = refused === undefined ? Date.parse(connection.expiresAt) - clock.now().getTime() > EARLY_MS : access !== refused;
      return { connection, access, refresh, isGood };
    };
    const first = await read();
    if (first.isGood) return first.access;

    return this.#inTurn(tenantId, provider.id, async () => {
        // Whoever had the lock before may have renewed it: a provider that changes the refresh token on each use
        // would take a second renewal with the old one as theft, and close the access.
        const now = await read();
        if (now.isGood) return now.access;
        const answer = await this.#post(provider, provider.tokenUrl, { grant_type: "refresh_token", refresh_token: now.refresh });
        if (!answer.ok) {
          // RFC 6749, 5.2: the grant is no good any more. Other refusals are ours, and trying again may work.
          if ((answer.body as { error?: unknown } | undefined)?.error !== "invalid_grant") throw refusalOf(answer);
          await this.#expire(tenantId, provider.id);
          throw notConnected();
        }
        const tokens = tokenSchema.parse(answer.body);
        await this.#save(tenantId, provider.id, tokens, tokens.refresh_token ?? now.refresh, now.connection.account);
        return tokens.access_token;
    });
  }
}
