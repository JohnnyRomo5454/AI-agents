/** What every messenger must do. Plain functions: see decision 13. */
import assert from "node:assert/strict";
import { AppError, type Messenger, type TextMessage } from "@ai-agents/contracts";

export interface MessengerFixture {
  messenger: Messenger;
  /** Who it writes to. */
  to: string;
  /** What arrived at the other side. */
  delivered(): { to: string; text: string }[];
  /** How the provider behaves the next time. */
  failNext(fault: { status: number; body: unknown } | { throws: "timeout" | "refused" }): void;
  /** Texts that must never be in an error: the keys. */
  secrets: readonly string[];
}

const message = ({ to }: MessengerFixture, text: string, key = "k1"): TextMessage => ({ to, subject: "A call", text, values: [text], idempotencyKey: key });
const problem = (work: Promise<unknown>): Promise<AppError> =>
  work.then(
    () => assert.fail("It should have failed"),
    (error: unknown) => (error instanceof AppError ? error : assert.fail(`Not an AppError: ${String(error)}`)),
  );

export const messengerContract: readonly { name: string; run: (fixture: MessengerFixture) => Promise<void> }[] = [
  {
    name: "delivers the text and gives an id",
    run: async (fixture) => {
      const { externalId } = await fixture.messenger.send(message(fixture, "Laura called: ¿mañana a las 3? 😀"));
      assert.notEqual(externalId, "");
      const [sent, ...others] = fixture.delivered();
      assert.equal(others.length, 0);
      assert.ok(sent?.text.includes("Laura called: ¿mañana a las 3? 😀"));
    },
  },
  {
    name: "cuts what does not fit, where it can be seen, instead of losing the message",
    run: async (fixture) => {
      await fixture.messenger.send(message(fixture, "😀".repeat(20_000)));
      const text = fixture.delivered()[0]?.text ?? "";
      assert.ok(text.isWellFormed());
      if (text.length < 40_000) assert.ok(text.trimEnd().endsWith("…"));
    },
  },
  {
    name: "says whether trying again can help",
    run: async (fixture) => {
      fixture.failNext({ throws: "refused" });
      assert.equal((await problem(fixture.messenger.send(message(fixture, "Hi")))).code, "unavailable");
      fixture.failNext({ status: 503, body: {} });
      assert.equal((await problem(fixture.messenger.send(message(fixture, "Hi")))).code, "unavailable");
      fixture.failNext({ status: 401, body: {} });
      assert.equal((await problem(fixture.messenger.send(message(fixture, "Hi")))).code, "unauthorized");
      fixture.failNext({ throws: "timeout" });
      assert.equal((await problem(fixture.messenger.send(message(fixture, "Hi")))).code, "timeout");
      assert.equal(fixture.delivered().length, 0);
    },
  },
  {
    name: "never puts a key, an address or the text in an error",
    run: async (fixture) => {
      for (const fault of [{ status: 400, body: { message: fixture.secrets.join(" ") } }, { throws: "timeout" as const }]) {
        fixture.failNext(fault);
        const { message: said } = await problem(fixture.messenger.send(message(fixture, "the private text")));
        for (const secret of [...fixture.secrets, fixture.to, "the private text"]) assert.ok(!said.includes(secret), `The error says "${secret}"`);
      }
    },
  },
];
