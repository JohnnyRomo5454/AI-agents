/*
 * The token address of Google for a service account, that checks the signature as Google says. Built by hand from
 * https://developers.google.com/identity/protocols/oauth2/service-account. Nothing was recorded from the real service.
 */
import { createVerify, generateKeyPairSync } from "node:crypto";
import type { Clock } from "@ai-agents/contracts";
import type { Fetch } from "../http/request.ts";
import { fakeServer, type FakeServer } from "./fake-http.ts";

export interface FakeServiceAccount extends FakeServer {
  email: string;
  /** The file that Google gives with the key. */
  file: string;
  /** The access token that is good now. */
  access: () => string;
  issued: () => number;
  /** Somebody deleted the key in the console of Google. */
  deleteKey: () => void;
  /** The access token stops working before its time. */
  breakAccess: () => void;
}

const decode = (part = ""): Record<string, unknown> => JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;

export function fakeServiceAccount(clock: Clock, email = "calls@bright-home.iam.gserviceaccount.test"): FakeServiceAccount {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  let issued = 0;
  let isDeleted = false;
  let broken = 0;
  const server = fakeServer(({ method, url, body }) => {
    const refused = { status: 400, body: { error: "invalid_grant", error_description: "Invalid JWT" } };
    const fields = new URLSearchParams(body);
    if (method !== "POST" || url.href !== "https://oauth2.googleapis.com/token") return { status: 404 };
    if (fields.get("grant_type") !== "urn:ietf:params:oauth:grant-type:jwt-bearer") return refused;
    const [header, claims, signature = ""] = (fields.get("assertion") ?? "").split(".");
    const { iss, aud, iat, exp, scope } = decode(claims) as { iss: string; aud: string; iat: number; exp: number; scope: string };
    const now = clock.now().getTime() / 1000;
    const isSigned = createVerify("RSA-SHA256").update(`${header ?? ""}.${claims ?? ""}`).verify(publicKey, signature, "base64url");
    if (isDeleted || !isSigned || decode(header).alg !== "RS256" || iss !== email || aud !== url.href || exp - iat > 3600 || Math.abs(now - iat) > 300 || scope === "") return refused;
    return { body: { access_token: `robot-${++issued}`, expires_in: 3600, token_type: "Bearer" } };
  });
  return {
    ...server,
    email,
    file: JSON.stringify({ type: "service_account", project_id: "bright-home", private_key_id: "key-1", private_key: privateKey, client_email: email, token_uri: "https://oauth2.googleapis.com/token" }),
    access: () => (issued === 0 || broken === issued ? "" : `robot-${issued}`),
    issued: () => issued,
    deleteKey: () => {
      isDeleted = true;
    },
    breakAccess: () => {
      broken = issued;
    },
  };
}

/** Each request goes to the stand-in of its host. */
export const byHost =
  (hosts: Readonly<Record<string, Fetch>>): Fetch =>
  (url, init) => {
    const to = hosts[new URL(url).host];
    return to === undefined ? Promise.resolve(new Response(null, { status: 404 })) : to(url, init);
  };
