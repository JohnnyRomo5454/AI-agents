import { AppError, HoldForReview, type ProcessedDocument, type TenantId } from "@ai-agents/contracts";
import { ManualClock } from "@ai-agents/core";
import { toPlain, toRows } from "@ai-agents/documents";
import { documentSinkContract, type SinkUnderTest } from "@ai-agents/documents/testing";
import { describe, expect, it } from "vitest";
import { MemoryCoordinator } from "../src/coordinator.ts";
import type { Fetch } from "../src/http/request.ts";
import type { AccessSession } from "../src/oauth/session.ts";
import { columnName, googleSheetsSink, KEY_COLUMN } from "../src/sinks/google-sheets.ts";
import { quickBooksSink } from "../src/sinks/quickbooks.ts";
import { webhookSink } from "../src/sinks/webhook.ts";
import { answeringLate, fakeServer } from "../src/testing/fake-http.ts";
import { fakeQuickBooks } from "../src/testing/fake-quickbooks.ts";
import { fakeSheets } from "../src/testing/fake-sheets.ts";
import { verifyWebhook } from "../src/webhook.ts";

const tenantId = "one" as TenantId;
const access: AccessSession = { use: (_, work) => work("token") };

const field = (value: unknown): ProcessedDocument["fields"][string] => ({ value, confidence: "high" });
const invoice = (changes: Record<string, unknown> = {}, id = "d1"): ProcessedDocument => ({
  id,
  fileName: "acme.pdf",
  type: "invoice",
  status: "approved",
  fields: Object.fromEntries(
    Object.entries({ supplier: "Acme Supplies LLC", number: "INV-1001", issueDate: "2026-03-15", dueDate: "2026-04-14", currency: "USD", total: 138.56, "lines.0.description": "Cloths", "lines.1.description": "=HYPERLINK(1)", ...changes }).map(
      ([name, value]) => [name, field(value)],
    ),
  ),
  failedRules: [],
  corrections: [],
  createdAt: "2026-03-16T10:00:00.000Z",
});

let ids = 0;
const shared = () => {
  const clock = new ManualClock("2026-03-16T10:00:00.000Z");
  return { clock, coordinator: new MemoryCoordinator(clock), token: () => `holder-${++ids}`, sleep: async () => new Promise<void>((resolve) => setImmediate(resolve)), access, tenantId };
};

describe("Google Sheets", () => {
  const world = ({ send }: { send?: (fetch: Fetch) => Fetch } = {}) => {
    const server = fakeSheets("sheet-1", "token");
    const common = shared();
    const sink = () => googleSheetsSink({ ...common, spreadsheetId: "sheet-1", sheet: "Bills' log", rows: (document) => toRows([document]), fetch: send?.(server.fetch) ?? server.fetch, timeoutMs: 50 });
    return { server, sink, rows: () => server.grid("Bills' log") };
  };
  /** Each row as names and values, so the order of the columns does not matter. */
  const records = (grid: unknown[][]) => grid.slice(1).map((row) => Object.fromEntries((grid[0] ?? []).map((name, index) => [String(name), row[index]])));

  it("writes the header and one row for each line, as plain values", async () => {
    const { sink, rows } = world();
    await sink().export(invoice(), "one/d1");
    expect(rows()[0]?.[0]).toBe(KEY_COLUMN);
    expect(records(rows())).toMatchObject([
      { [KEY_COLUMN]: "one/d1#1", total: 138.56, "lines.description": "Cloths" },
      { [KEY_COLUMN]: "one/d1#2", total: 138.56, "lines.description": "=HYPERLINK(1)" },
    ]);
  });

  it("adds nothing twice, also after somebody sorted the rows and moved the columns", async () => {
    const { sink, rows } = world();
    await sink().export(invoice(), "one/d1");
    await sink().export(invoice({ number: "INV-2" }, "d2"), "one/d2");
    const grid = rows();
    const moved = grid.map((row) => [...row].reverse());
    grid.splice(0, grid.length, moved[0] ?? [], ...moved.slice(1).reverse());
    await sink().export(invoice(), "one/d1");
    await sink().export(invoice({ number: "INV-3" }, "d3"), "one/d3");
    expect(records(rows()).map((row) => row[KEY_COLUMN]).sort()).toEqual(["one/d1#1", "one/d1#2", "one/d2#1", "one/d2#2", "one/d3#1", "one/d3#2"]);
    expect(records(rows()).filter((row) => row.number === "INV-3")).toHaveLength(2);
  });

  it("adds once when two processes export the same document at the same time", async () => {
    const { sink, rows } = world();
    await Promise.all([sink().export(invoice(), "one/d1"), sink().export(invoice(), "one/d1"), sink().export(invoice({}, "d2"), "one/d2")]);
    expect(rows()).toHaveLength(5);
  });

  it("adds nothing twice when the answer to the append arrives after the deadline", async () => {
    let late = true;
    const { sink, rows } = world({ send: (fetch) => answeringLate(fetch, (method) => late && method === "POST") });
    await expect(sink().export(invoice(), "one/d1")).rejects.toMatchObject({ code: "timeout" });
    late = false;
    await sink().export(invoice(), "one/d1");
    expect(rows()).toHaveLength(3);
  });

  it("fails as not let in when the access is gone", async () => {
    const { sink, server } = world();
    server.tokens.clear();
    await expect(sink().export(invoice(), "one/d1")).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("names columns as a spreadsheet does", () => {
    expect([0, 25, 26, 27, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AB", "ZZ", "AAA"]);
  });
});

describe("QuickBooks Online", () => {
  const world = ({ send }: { send?: (fetch: Fetch) => Fetch } = {}) => {
    const server = fakeQuickBooks("realm-1", "token", ["Acme Supplies LLC", "O'Brien Glass"]);
    const common = shared();
    const sink = () => quickBooksSink({ ...common, company: async () => "realm-1", expenseAccountId: "7", environment: "sandbox", fetch: send?.(server.fetch) ?? server.fetch, timeoutMs: 50 });
    return { server, sink };
  };

  it("enters an unpaid bill and never touches a payment", async () => {
    const { sink, server } = world();
    expect(await sink().export(invoice(), "one/d1")).toEqual({ externalId: "bill-1" });
    expect(server.bills).toEqual([
      expect.objectContaining({ VendorRef: { value: "1" }, DocNumber: "INV-1001", TxnDate: "2026-03-15", DueDate: "2026-04-14", Line: [expect.objectContaining({ Amount: 138.56, AccountBasedExpenseLineDetail: { AccountRef: { value: "7" } } })] }),
    ]);
    expect(server.requests.filter(({ url }) => /payment/i.test(url.pathname))).toEqual([]);
  });

  it("enters it once: repeated, sent twice at the same time, or entered before by a person", async () => {
    const { sink, server } = world();
    await Promise.all([sink().export(invoice(), "one/d1"), sink().export(invoice(), "one/d1")]);
    // Another copy of the same invoice, which the reader did not see as a duplicate.
    expect(await sink().export(invoice({}, "d9"), "one/d9")).toEqual({ externalId: "bill-1" });
    expect(server.bills).toHaveLength(1);
  });

  it("finds it when the answer to the create arrives after the deadline", async () => {
    let late = true;
    const { sink, server } = world({ send: (fetch) => answeringLate(fetch, (method) => late && method === "POST") });
    await expect(sink().export(invoice(), "one/d1")).rejects.toMatchObject({ code: "timeout" });
    late = false;
    expect(await sink().export(invoice(), "one/d1")).toEqual({ externalId: "bill-1" });
    expect(server.bills).toHaveLength(1);
  });

  it.each([
    ["a supplier it does not know", { supplier: "Nobody Inc" }, "not a supplier"],
    ["no supplier", { supplier: null }, "needs a supplier"],
    ["a total that is not to be paid", { total: -5 }, "needs a supplier"],
  ])("sends back to a person an invoice with %s, and creates nothing", async (_, changes, message) => {
    const { sink, server } = world();
    const error = await sink()
      .export(invoice(changes), "one/d1")
      .catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(HoldForReview);
    expect((error as AppError).message).toContain(message);
    expect(server.bills).toEqual([]);
  });

  it("writes a name with a quote safely, and ignores what is not an invoice", async () => {
    const { sink, server } = world();
    await sink().export(invoice({ supplier: "O'Brien Glass" }), "one/d1");
    expect(server.bills[0]?.VendorRef).toEqual({ value: "2" });
    const before = server.requests.length;
    expect(await sink().export({ ...invoice(), type: "purchase-order" }, "one/d2")).toEqual({ externalId: "not sent: only invoices become bills" });
    expect(server.requests).toHaveLength(before);
  });
});

describe("the webhook of documents", () => {
  it("sends the values signed, with the same delivery id on every try", async () => {
    const server = fakeServer(() => ({ status: 200 }));
    const clock = new ManualClock("2026-03-16T10:00:00.000Z");
    const sink = webhookSink({ tenantId, url: "https://hooks.bright-home.test/documents", secret: "an-invented-secret", clock, fetch: server.fetch, plain: (document) => toPlain(document) });
    await sink.export(invoice(), "one/d1");
    await sink.export(invoice(), "one/d1");
    const [first, second] = server.requests;
    expect([first?.headers["x-webhook-id"], second?.headers["x-webhook-id"]]).toEqual(["one%2Fd1", "one%2Fd1"]);
    expect(() => verifyWebhook({ body: first?.body ?? "", header: (name) => first?.headers[name], secret: "an-invented-secret", clock })).not.toThrow();
    expect(() => verifyWebhook({ body: `${first?.body ?? ""} `, header: (name) => first?.headers[name], secret: "an-invented-secret", clock })).toThrow(AppError);
    expect(JSON.parse(first?.body ?? "{}")).toMatchObject({ event: "document.approved", business: "one", document: { values: { total: 138.56 } } });
  });
});

const CONTRACT: Record<string, () => SinkUnderTest> = {
  "Google Sheets": () => {
    const server = fakeSheets("sheet-1", "token");
    const sink = googleSheetsSink({ ...shared(), spreadsheetId: "sheet-1", sheet: "Bills", rows: (document) => toRows([document]), fetch: server.fetch });
    return { sink, copies: async () => Math.max(0, server.grid("Bills").length - 1) };
  },
  "QuickBooks Online": () => {
    const server = fakeQuickBooks("realm-1", "token", ["Acme Supplies LLC"]);
    const sink = quickBooksSink({ ...shared(), company: async () => "realm-1", expenseAccountId: "7", environment: "sandbox", fetch: server.fetch });
    return { sink, copies: async () => server.bills.length };
  },
  // The receiver of a webhook keeps one of each delivery id.
  "the signed webhook": () => {
    const server = fakeServer(() => ({ status: 200 }));
    const sink = webhookSink({ tenantId, url: "https://hooks.bright-home.test/documents", secret: "an-invented-secret", clock: new ManualClock("2026-03-16T10:00:00.000Z"), fetch: server.fetch, plain: (document) => toPlain(document) });
    return { sink, copies: async () => new Set(server.requests.map(({ headers }) => headers["x-webhook-id"])).size };
  },
};

describe.each(Object.entries(CONTRACT))("%s as a destination", (_, create) => {
  it.each(documentSinkContract)("$name", ({ check }) => check(create()));
});
