import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "@ai-agents/contracts";

export type SignatureEncoding = "hex" | "base64";

/** Compares without telling, through the time it takes, how many characters were right. For signatures and tokens. */
export function constantTimeEqual(a: string, b: string): boolean {
  // Hashed first so both sides always have the same length, which `timingSafeEqual` needs.
  const digest = (value: string): Buffer => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** HMAC-SHA256. */
export function signHmac(payload: string | Uint8Array, secret: string, encoding: SignatureEncoding = "hex"): string {
  // Node accepts an empty key, and then anyone can sign: a missing variable would open the door.
  if (secret === "") throw new AppError("internal", "The signing secret is empty");
  return createHmac("sha256", secret).update(payload).digest(encoding);
}

export interface SignedPayload {
  /** The exact bytes received. Parsing and writing the JSON again changes them. */
  payload: string | Uint8Array;
  /** Without the prefix that some services add, such as "sha256=". */
  signature: string | undefined;
  secret: string;
  encoding?: SignatureEncoding;
}

export function verifyHmac({ payload, signature, secret, encoding = "hex" }: SignedPayload): boolean {
  const expected = signHmac(payload, secret, encoding);
  if (!signature) return false;
  return constantTimeEqual(expected, encoding === "hex" ? signature.toLowerCase() : signature);
}
