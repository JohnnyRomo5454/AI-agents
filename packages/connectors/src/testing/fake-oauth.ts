/*
 * A token endpoint that changes the refresh token on every use, as Intuit does, and takes reuse as theft.
 * Built by hand from RFC 6749 (https://www.rfc-editor.org/rfc/rfc6749#section-6); that the providers behave so is
 * [VERIFICAR]. */
import { fakeServer, type FakeServer } from "./fake-http.ts";

export interface FakeOAuth extends FakeServer {
  /** The access token that is good now. */
  access: () => string;
  /** The business removes the app from its account. */
  revoke: () => void;
  refreshes: () => number;
  /** The access token stops working before its time; the way to renew it still works. */
  breakAccess: () => void;
}

export function fakeOAuth(): FakeOAuth {
  let generation = 0;
  let refreshes = 0;
  let revoked = false;
  let broken = -1;
  /** The first generation of the access that stands: a new permission starts another one. */
  let grant = 0;
  const tokens = (): { access_token: string; refresh_token: string; expires_in: number; token_type: string } => ({
    access_token: `access-${generation}`,
    refresh_token: `refresh-${generation}`,
    expires_in: 3600,
    token_type: "bearer",
  });
  const server = fakeServer(async ({ url, body }) => {
    const fields = new URLSearchParams(body);
    await new Promise((resolve) => setImmediate(resolve));
    if (url.pathname.endsWith("/revoke")) {
      revoked = true;
      return {};
    }
    if (fields.get("grant_type") === "authorization_code") {
      revoked = false;
      grant = ++generation;
      return { body: tokens() };
    }
    const given = Number(fields.get("refresh_token")?.replace("refresh-", ""));
    // One of an access of before is just no good any more.
    if (given < grant) return { status: 400, body: { error: "invalid_grant" } };
    if (revoked || given !== generation) {
      // A token used twice: the whole access is taken away.
      revoked = true;
      return { status: 400, body: { error: "invalid_grant" } };
    }
    generation++;
    refreshes++;
    return { body: tokens() };
  });
  return {
    ...server,
    access: () => (revoked || broken === generation ? "" : `access-${generation}`),
    breakAccess: () => {
      broken = generation;
    },
    revoke: () => {
      revoked = true;
    },
    refreshes: () => refreshes,
  };
}
