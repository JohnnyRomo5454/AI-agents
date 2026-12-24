/* Secrets that have to be read back, such as the token of another system, kept encrypted. */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { AppError } from "@ai-agents/contracts";

export interface Sealer {
  /** `about` says whose it is: what was sealed for one cannot be opened as another one's. */
  seal(values: Record<string, string>, about?: string): string;
  open(sealed: string, about?: string): Record<string, string>;
}

/** AES-256-GCM with a key derived from `secret`, a different one for each purpose. */
export function createSealer(secret: string, purpose: string): Sealer {
  if (secret === "") throw new AppError("internal", "The encryption secret is empty");
  const key = Buffer.from(hkdfSync("sha256", secret, "ai-agents", purpose, 32));
  return {
    seal(values, about = "") {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(about));
      const body = Buffer.concat([cipher.update(JSON.stringify(values), "utf8"), cipher.final()]);
      return [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".");
    },
    open(sealed, about = "") {
      try {
        const [iv, tag, body] = sealed.split(".").map((part) => Buffer.from(part, "base64url"));
        const decipher = createDecipheriv("aes-256-gcm", key, iv ?? Buffer.alloc(0), { authTagLength: 16 });
        decipher.setAAD(Buffer.from(about));
        decipher.setAuthTag(tag ?? Buffer.alloc(0));
        return JSON.parse(Buffer.concat([decipher.update(body ?? Buffer.alloc(0)), decipher.final()]).toString("utf8")) as Record<string, string>;
      } catch (cause) {
        throw new AppError("internal", "What was encrypted cannot be read: was the secret changed?", { cause });
      }
    },
  };
}
