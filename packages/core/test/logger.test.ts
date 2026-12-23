import { describe, expect, it } from "vitest";
import { ManualClock, createLogger, redact, type LoggerOptions } from "../src/index.ts";

function setup(options: LoggerOptions = {}) {
  const lines: string[] = [];
  const logger = createLogger({
    scope: "test",
    level: "debug",
    clock: new ManualClock("2026-01-05T10:00:00Z"),
    sink: (line) => lines.push(line),
    secrets: [],
    ...options,
  });
  return { logger, lines, last: () => JSON.parse(lines.at(-1) ?? "null") as Record<string, unknown> };
}

describe("createLogger", () => {
  it("writes one JSON line with time, level, scope and data", () => {
    const { logger, lines } = setup();
    logger.info("Run started", { runId: "run_1" });
    expect(lines).toEqual([
      '{"time":"2026-01-05T10:00:00.000Z","level":"info","scope":"test","msg":"Run started","runId":"run_1"}',
    ]);
  });

  it("skips lines below the level", () => {
    const { logger, lines } = setup({ level: "warn" });
    logger.debug("a");
    logger.info("b");
    logger.warn("c");
    logger.error("d");
    expect(lines).toHaveLength(2);
  });

  it("child loggers extend the scope and keep the ids of the run", () => {
    const { logger, last } = setup({ context: { tenantId: "tenant_1" } });
    logger.child("engine", { conversationId: "conv_1" }).child("tools", { runId: "run_1" }).info("ok");
    expect(last()).toMatchObject({
      scope: "test:engine:tools",
      tenantId: "tenant_1",
      conversationId: "conv_1",
      runId: "run_1",
    });
  });

  it("does not let data overwrite the reserved fields", () => {
    const { logger, last } = setup();
    logger.error("real", { level: "debug", msg: "fake", time: "never" });
    expect(last()).toMatchObject({ level: "error", msg: "real", time: "2026-01-05T10:00:00.000Z" });
  });

  it("hides a known secret in the message, a nested object, a list and the text of an error", () => {
    const secret = "my-private-value";
    const { logger, lines } = setup({ secrets: [secret] });
    logger.error(`using ${secret}`, {
      nested: { deep: { url: `https://x.test/${secret}` } },
      list: ["a", [{ note: `key ${secret}` }]],
      error: new Error(`rejected ${secret}`, { cause: new Error(`cause ${secret}`) }),
      [`by ${secret}`]: 1,
    });
    expect(lines[0]).toContain("[REDACTED]");
    expect(lines[0]).not.toContain(secret);
  });

  it("leaves nothing of a secret that starts with another one", () => {
    const { logger, lines } = setup({ secrets: ["abcdefgh", "abcdefgh-second-part"] });
    logger.info("abcdefgh-second-part");
    expect(lines[0]).not.toContain("second-part");
  });

  it("hides a known secret inside a URL and inside JSON text, where it is written in another way", () => {
    const secret = 'pa ss/w"ord+1234';
    const { logger, lines } = setup({ secrets: [secret] });
    logger.info("a", { url: `https://x.test/${encodeURIComponent(secret)}`, body: JSON.stringify({ x: secret }) });
    expect(lines[0]).not.toMatch(/ord(\+|%2B)1234/);
  });

  it("still writes the line when the data cannot be read", () => {
    const { logger, last } = setup();
    const broken = {
      get value(): string {
        throw new Error("no");
      },
    };
    expect(() => logger.error("Something failed", { broken })).not.toThrow();
    expect(last()).toMatchObject({ level: "error", msg: "Something failed" });
  });
});

describe("redact: secrets", () => {
  it("hides sensitive keys at any depth, whatever their spelling", () => {
    const input = {
      headers: { Authorization: "x", "X-Api-Key": "x", cookie: "x" },
      list: [{ client_secret: "x" }, { accessToken: "x" }, { password: 1234 }],
      pwd: "x",
      tokens: ["x"],
    };
    expect(JSON.stringify(redact(input)).match(/\[REDACTED\]/g)).toHaveLength(8);
  });

  it("keeps harmless keys that only look similar", () => {
    const usage = { inputTokens: 10, outputTokens: 5, keyword: "roof", monkey: true };
    expect(redact(usage)).toEqual(usage);
  });

  it.each([
    ["Authorization failed for Bearer abcdef123456", "abcdef123456"],
    ["key sk-demo-1234567890abcdef", "1234567890abcdef"],
    ["GET https://api.test/v1?api_key=abc123&page=2", "abc123"],
    ["login failed, password=hunter2", "hunter2"],
    ["postgres://app:hunter2@db.test/crm", "hunter2"],
    ['400 from the server: {"client_secret":"hunter2","page":1}', "hunter2"],
    ['escaped twice: {\\"access_token\\": \\"hunter2\\"}', "hunter2"],
  ])("hides secrets inside text: %s", (text, secret) => {
    expect(redact(text)).not.toContain(secret);
    expect(redact(new Error(text))).not.toMatchObject({ message: text });
  });

  it("hides basic credentials, and not the name of a service", () => {
    expect(redact("Authorization: Basic YXBwOmh1bnRlcjI=")).toBe("Authorization: [REDACTED]");
    expect(redact("Basic cleaning on Monday")).toBe("Basic cleaning on Monday");
  });

  it("keeps the rest of a URL readable", () => {
    expect(redact("https://api.test/v1?api_key=abc123&page=2")).toBe("https://api.test/v1?api_key=[REDACTED]&page=2");
  });
});

describe("redact: people", () => {
  it("masks emails and phones wherever they are, and keeps ids and dates", () => {
    expect(
      redact({
        note: "Laura (laura@example.test, +1 512 555 0199) called",
        customer: { email: "laura@example.test", phone: "555-0199", channelUserId: "15125550199" },
        error: new Error("duplicate key: laura@example.test").message,
        conversationId: "conv_123e4567-e89b-12d3-a456-426614174000",
        id: "123e4567-e89b-12d3-a456-426614174000",
        at: "2026-01-05T10:00:00.000Z",
        day: "2026-01-05 10:00",
      }),
    ).toEqual({
      note: "Laura (l***@example.test, ***0199) called",
      customer: { email: "l***@example.test", phone: "***0199", channelUserId: "***0199" },
      error: "duplicate key: l***@example.test",
      conversationId: "conv_123e4567-e89b-12d3-a456-426614174000",
      id: "123e4567-e89b-12d3-a456-426614174000",
      at: "2026-01-05T10:00:00.000Z",
      day: "2026-01-05 10:00",
    });
  });

  it("masks a phone field even when it is a number or has an odd format", () => {
    expect(redact({ phone: 5125550199, customerPhone: "512/555/0199", mobile: "0199" })).toEqual({
      phone: "***0199",
      customerPhone: "***0199",
      mobile: "***",
    });
  });
});

describe("redact: shapes", () => {
  it("serializes errors with their cause and their own fields", () => {
    const error = Object.assign(new Error("outer", { cause: new Error("Bearer abcdef123456") }), { code: "E1" });
    expect(redact(error)).toMatchObject({ name: "Error", message: "outer", code: "E1", cause: { message: "[REDACTED]" } });
  });

  it("survives circular references, and does not confuse them with repeated ones", () => {
    const shared = { a: 1 };
    const loop: Record<string, unknown> = { first: shared, second: shared };
    loop.self = loop;
    expect(redact(loop)).toEqual({ first: { a: 1 }, second: { a: 1 }, self: "[Circular]" });
  });

  it("shows headers, without their secrets", () => {
    const headers = new Headers({ authorization: "abc", "content-type": "text/plain" });
    expect(redact({ headers })).toEqual({ headers: { authorization: "[REDACTED]", "content-type": "text/plain" } });
  });

  it("handles dates, bigint, maps, sets, URLs and bytes", () => {
    const value = {
      d: new Date(0),
      bad: new Date("x"),
      n: 1n,
      m: new Map([["token", "x"]]),
      s: new Set([1]),
      u: new URL("https://api.test/?key=abc123"),
      body: new TextEncoder().encode("password"),
    };
    expect(redact(value)).toEqual({
      d: "1970-01-01T00:00:00.000Z",
      bad: null,
      n: "1",
      m: { token: "[REDACTED]" },
      s: [1],
      u: "https://api.test/?key=[REDACTED]",
      body: "[8 bytes]",
    });
  });
});
