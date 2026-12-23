/** What every channel must do. Plain functions: see decision 13. */
import assert from "node:assert/strict";
import { AppError, type Channel, type OutboundMessage, type RawRequest, type TenantId } from "@ai-agents/contracts";
import { splitForChannel } from "../text.ts";

export interface TestMessage {
  id: string;
  text: string;
}

export interface ChannelFixture {
  channel: Channel;
  /** Signed requests with these messages of one person: one for all of them, or one each when that is how it works. */
  requests(messages: readonly TestMessage[]): RawRequest[];
  /** A request that must be rejected: signed by somebody else. */
  forged(): RawRequest;
  /** A signed delivery receipt, or an update without messages. */
  receipt(): RawRequest;
  /** Who `send` writes to. */
  recipient: string;
  /** What arrived at the other side: text and buttons of each message, in order. */
  delivered(): { text: string; buttons: string[] }[];
}

const outbound = (fixture: ChannelFixture, text: string, key: string, options?: string[]): OutboundMessage => ({
  tenantId: "bright-home" as TenantId,
  to: { channelUserId: fixture.recipient },
  text,
  language: "en",
  idempotencyKey: key,
  ...(options === undefined ? {} : { options }),
});

const one = (fixture: ChannelFixture, message: TestMessage): RawRequest => {
  const [request] = fixture.requests([message]);
  assert.ok(request !== undefined);
  return request;
};

const rejectsWith = (code: string) => (error: unknown): boolean => error instanceof AppError && error.code === code;

export const channelContract: readonly { name: string; run: (fixture: ChannelFixture) => Promise<void> }[] = [
  {
    name: "accepts a signed request and rejects a forged one",
    run: async (fixture) => {
      await fixture.channel.verify(one(fixture, { id: "m1", text: "Hi" }));
      await assert.rejects(fixture.channel.verify(fixture.forged()), rejectsWith("unauthorized"));
      await assert.rejects(fixture.channel.verify({ headers: {}, body: Buffer.from("{}"), query: {} }), rejectsWith("unauthorized"));
    },
  },
  {
    name: "reads a message, and the same delivery twice has the same id",
    run: async (fixture) => {
      const request = one(fixture, { id: "m1", text: "Are you open?" });
      const [first, ...others] = fixture.channel.parse(request);
      assert.equal(others.length, 0);
      assert.equal(first?.text, "Are you open?");
      assert.ok(first.customer.channelUserId !== "");
      assert.ok(!Number.isNaN(Date.parse(first.sentAt)));
      assert.equal(fixture.channel.parse(request)[0]?.externalId, first.externalId);
      assert.notEqual(fixture.channel.parse(one(fixture, { id: "m2", text: "Are you open?" }))[0]?.externalId, first.externalId);
    },
  },
  {
    name: "reads every message of a batch, in order",
    run: async (fixture) => {
      const requests = fixture.requests([{ id: "m1", text: "one" }, { id: "m2", text: "two" }, { id: "m3", text: "three" }]);
      const messages = requests.flatMap((request) => fixture.channel.parse(request));
      assert.deepEqual(messages.map(({ text }) => text), ["one", "two", "three"]);
      assert.equal(new Set(messages.map(({ externalId }) => externalId)).size, 3);
    },
  },
  {
    name: "a delivery receipt has no messages",
    run: async (fixture) => {
      await fixture.channel.verify(fixture.receipt());
      assert.deepEqual(fixture.channel.parse(fixture.receipt()), []);
    },
  },
  {
    name: "sends a text as long as it says it can, and refuses a longer one",
    run: async (fixture) => {
      const { maxTextLength } = fixture.channel.capabilities;
      await fixture.channel.send(outbound(fixture, "a".repeat(maxTextLength), "k1"));
      await assert.rejects(fixture.channel.send(outbound(fixture, "a".repeat(maxTextLength + 1), "k2")), rejectsWith("invalid_input"));
    },
  },
  {
    name: "a long answer goes in pieces that fit, with the options at the end",
    run: async (fixture) => {
      const text = "A sentence about cleaning. ".repeat(900);
      const pieces = splitForChannel(text, ["Yes", "No"], fixture.channel.capabilities);
      for (const [index, piece] of pieces.entries()) await fixture.channel.send(outbound(fixture, piece.text, `long-${index}`, piece.options));
      const delivered = fixture.delivered();
      assert.equal(delivered.length, pieces.length);
      const words = (value: string): number => value.match(/cleaning/g)?.length ?? 0;
      assert.equal(words(delivered.map((one) => one.text).join(" ")), 900);
      const last = delivered.at(-1);
      assert.ok(["Yes", "No"].every((option) => last?.buttons.includes(option) || last?.text.includes(option)));
    },
  },
  {
    name: "writes as a numbered list the options that cannot be buttons",
    run: async (fixture) => {
      const options = ["Monday at nine in the morning, with the two of us at home", "Tuesday", "Wednesday", "Thursday"];
      await fixture.channel.send(outbound(fixture, "When?", "k1", options));
      const [sent] = fixture.delivered();
      assert.ok(options.every((option, index) => sent?.buttons.includes(option) || sent?.text.includes(`${index + 1}. ${option}`)));
    },
  },
];
