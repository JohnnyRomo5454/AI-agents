/** What every `DocumentSink` has to do: keep one copy of what it is given under one key, however often it is given. */
import assert from "node:assert/strict";
import type { DocumentSink, ProcessedDocument } from "@ai-agents/contracts";

export interface SinkUnderTest {
  sink: DocumentSink;
  /** How many different documents the destination holds now. */
  copies: () => Promise<number>;
}

export interface SinkCase {
  name: string;
  check: (under: SinkUnderTest) => Promise<void>;
}

/** An approved invoice. Each id has its own number, so no destination takes two of them for the same one. */
export function contractInvoice(id: string): ProcessedDocument {
  const values = { supplier: "Acme Supplies LLC", number: `INV-${id}`, issueDate: "2026-03-15", currency: "USD", total: 90 };
  return {
    id,
    fileName: `${id}.pdf`,
    type: "invoice",
    status: "approved",
    fields: Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { value, confidence: "high" }])),
    failedRules: [],
    corrections: [],
    createdAt: "2026-03-16T10:00:00.000Z",
  };
}

const send = (sink: DocumentSink, id: string) => sink.export(contractInvoice(id), `business/${id}`);

export const documentSinkContract: readonly SinkCase[] = [
  {
    name: "says where it left the document, the same every time",
    check: async ({ sink, copies }) => {
      const first = await send(sink, "d1");
      assert.ok(first.externalId.length > 0);
      assert.deepEqual(await send(sink, "d1"), first);
      assert.equal(await copies(), 1);
    },
  },
  {
    name: "keeps one copy of what arrives twice at the same time",
    check: async ({ sink, copies }) => {
      await Promise.all([send(sink, "d1"), send(sink, "d1")]);
      assert.equal(await copies(), 1);
    },
  },
  {
    name: "keeps another document apart",
    check: async ({ sink, copies }) => {
      await send(sink, "d1");
      await send(sink, "d2");
      assert.equal(await copies(), 2);
    },
  },
];
