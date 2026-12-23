import { AppError } from "@ai-agents/contracts";
import { describe, expect, it } from "vitest";
import { constantTimeEqual, signHmac, verifyHmac } from "../src/index.ts";

const secret = "demo-signing-secret";
const payload = new TextEncoder().encode('{"text":"Hola, ¿qué tal?"}');
const signature = signHmac(payload, secret);

describe("HMAC signatures", () => {
  it("matches a published test vector (RFC 4231, case 2)", () => {
    expect(signHmac("what do ya want for nothing?", "Jefe")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  it("accepts a valid signature, in hex of any case and in base64", () => {
    expect(verifyHmac({ payload, signature, secret })).toBe(true);
    expect(verifyHmac({ payload, signature: signature.toUpperCase(), secret })).toBe(true);
    expect(verifyHmac({ payload, signature: signHmac(payload, secret, "base64"), secret, encoding: "base64" })).toBe(true);
  });

  it.each([
    ["changed", `${signature.startsWith("0") ? "1" : "0"}${signature.slice(1)}`],
    ["empty", ""],
    ["absent", undefined],
    ["shorter", signature.slice(0, -2)],
    ["longer", `${signature}00`],
    ["not hex", "ñ".repeat(64)],
    ["from another secret", signHmac(payload, "another-secret")],
  ])("rejects a signature that is %s", (_, bad) => {
    expect(verifyHmac({ payload, signature: bad, secret })).toBe(false);
  });

  it("rejects the same signature over other bytes", () => {
    expect(verifyHmac({ payload: '{"text": "Hola, ¿qué tal?"}', signature, secret })).toBe(false);
  });

  it("refuses to work with an empty secret instead of trusting everyone", () => {
    expect(() => verifyHmac({ payload, signature, secret: "" })).toThrow(AppError);
  });

  it("compares tokens of any length", () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
    expect(constantTimeEqual("", "abc")).toBe(false);
  });
});
