/** The systems that give access by OAuth 2.0, with what each one does its own way. */

export interface OAuthApp {
  clientId: string;
  clientSecret: string;
}

export interface OAuthProvider extends OAuthApp {
  id: string;
  authorizeUrl: string;
  tokenUrl: string;
  revokeUrl: string;
  /** The least that the connector needs. */
  scopes: readonly string[];
  /** Whether it takes a PKCE challenge. */
  pkce: boolean;
  /** How the app says who it is to the token and revoke addresses. */
  clientAuth: "body" | "basic";
  authorizeParams?: Readonly<Record<string, string>>;
}

/**
 * Addresses from the official package `google-auth-library`. Scopes and the two parameters that bring a refresh
 * token: https://developers.google.com/identity/protocols/oauth2/web-server
 */
export const googleProvider = (app: OAuthApp): OAuthProvider => ({
  ...app,
  id: "google",
  authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenUrl: "https://oauth2.googleapis.com/token",
  revokeUrl: "https://oauth2.googleapis.com/revoke",
  scopes: ["https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/spreadsheets"],
  pkce: true,
  clientAuth: "body",
  authorizeParams: { access_type: "offline", prompt: "consent" },
});

/**
 * Addresses and scope from the official package `intuit-oauth` 4.2.5.
 * https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/oauth-2.0
 * Its discovery document gives the same addresses and does not speak of PKCE:
 * https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/oauth-openid-discovery-doc
 */
export const quickbooksProvider = (app: OAuthApp): OAuthProvider => ({
  ...app,
  id: "quickbooks",
  authorizeUrl: "https://appcenter.intuit.com/connect/oauth2",
  tokenUrl: "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer",
  revokeUrl: "https://developer.api.intuit.com/v2/oauth2/tokens/revoke",
  scopes: ["com.intuit.quickbooks.accounting"],
  pkce: false,
  clientAuth: "basic",
});
