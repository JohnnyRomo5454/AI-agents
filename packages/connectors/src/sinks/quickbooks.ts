/*
 * Enters an approved supplier invoice in QuickBooks Online as a bill. A bill there is money that is owed: it is
 * paid only by a separate "bill payment", which this connector never makes. A supplier that QuickBooks does not
 * know is not created: the document goes back to a person.
 *
 * API: https://developer.intuit.com/app/developer/qbo/docs/api/accounting/all-entities/bill
 * Minor version: https://developer.intuit.com/app/developer/qbo/docs/learn/explore-the-quickbooks-online-api/minor-versions
 * To try with a sandbox company, since that reference cannot be read without a browser: the fields of the bill, the
 * `requestid` parameter that makes a repeated create give the same bill, the escaping of a quote in a query and what
 * a currency other than the one of the company needs.
 */
import { createHash } from "node:crypto";
import { HoldForReview, type Clock, type Coordinator, type DocumentSink, type ProcessedDocument, type TenantId } from "@ai-agents/contracts";
import { fold } from "@ai-agents/core";
import { z } from "zod";
import { withLock } from "../coordinator.ts";
import { call, type CallOptions } from "../http/request.ts";
import type { AccessSession } from "../oauth/session.ts";

export interface QuickBooksSinkOptions extends CallOptions {
  tenantId: TenantId;
  /** The company, as QuickBooks names it (realm id). */
  company: () => Promise<string>;
  /** Where the expense of a bill goes, until an accountant says better. */
  expenseAccountId: string;
  environment: "sandbox" | "production";
  access: AccessSession;
  coordinator: Coordinator;
  clock: Clock;
  token: () => string;
  sleep: (ms: number) => Promise<void>;
}

const HOSTS = { sandbox: "https://sandbox-quickbooks.api.intuit.com", production: "https://quickbooks.api.intuit.com" };
const MINOR_VERSION = "75";
/** The longest number of a document that QuickBooks takes. */
const MAX_NUMBER = 21;

const vendorsSchema = z.object({ QueryResponse: z.object({ Vendor: z.array(z.object({ Id: z.string(), DisplayName: z.string() })).default([]) }) });
const billSchema = z.object({ Id: z.string(), VendorRef: z.object({ value: z.string() }), TotalAmt: z.number().optional(), Line: z.array(z.object({ Amount: z.number().optional() })).default([]) });
const billsSchema = z.object({ QueryResponse: z.object({ Bill: z.array(billSchema).default([]) }) });
const createdSchema = z.object({ Bill: z.object({ Id: z.string() }) });

const quoted = (value: string): string => `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
/** Cut short, two long numbers could become the same one: the end keeps them apart. */
const docNumber = (number: string): string =>
  number.length <= MAX_NUMBER ? number : `${number.slice(0, MAX_NUMBER - 7)}-${createHash("sha256").update(number).digest("hex").slice(0, 6)}`;
const amountOf = ({ TotalAmt, Line }: z.output<typeof billSchema>): number => TotalAmt ?? Line.reduce((sum, { Amount = 0 }) => sum + Amount, 0);
const text = (document: ProcessedDocument, name: string): string | undefined => {
  const value = document.fields[name]?.value;
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
};

export function quickBooksSink(options: QuickBooksSinkOptions): DocumentSink {
  const { tenantId, company, expenseAccountId, environment, access, coordinator, clock, token, sleep } = options;

  const send = async (method: "GET" | "POST", path: string, query: Record<string, string>, body?: unknown): Promise<unknown> => {
    const base = `${HOSTS[environment]}/v3/company/${encodeURIComponent(await company())}`;
    return access.use(tenantId, (accessToken) =>
      call(
        {
          method,
          url: `${base}/${path}?${new URLSearchParams({ ...query, minorversion: MINOR_VERSION }).toString()}`,
          headers: { authorization: `Bearer ${accessToken}`, accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }) },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        options,
      ),
    );
  };
  const search = (statement: string): Promise<unknown> => send("GET", "query", { query: statement });

  return {
    name: "quickbooks",
    export: async (document, idempotencyKey) => {
      // Orders and contracts are not money owed.
      if (document.type !== "invoice") return { externalId: "not sent: only invoices become bills" };
      const supplier = text(document, "supplier");
      const full = text(document, "number");
      const total = document.fields.total?.value;
      if (supplier === undefined || full === undefined || typeof total !== "number" || total <= 0) {
        throw new HoldForReview("A bill needs a supplier, a number and an amount to pay. Correct them, or enter it by hand");
      }
      const { QueryResponse } = vendorsSchema.parse(await search(`select * from Vendor where DisplayName = ${quoted(supplier)}`));
      const vendor = QueryResponse.Vendor.find(({ DisplayName }) => fold(DisplayName) === fold(supplier));
      if (vendor === undefined) throw new HoldForReview(`"${supplier}" is not a supplier in QuickBooks: add it there, then approve again`);

      const number = docNumber(full);
      const externalId = await withLock(
        coordinator,
        tenantId,
        `quickbooks:${vendor.Id}:${number}`,
        async () => {
          const found = billsSchema.parse(await search(`select * from Bill where DocNumber = ${quoted(number)}`));
          // Entered before, by us or by a person.
          const existing = found.QueryResponse.Bill.find(({ VendorRef }) => VendorRef.value === vendor.Id);
          if (existing !== undefined) {
            if (Math.abs(amountOf(existing) - total) >= 0.005) {
              throw new HoldForReview(`QuickBooks already has bill ${full} of this supplier, for another amount. Check which one is right before entering it`);
            }
            return existing.Id;
          }
          const issued = text(document, "issueDate");
          const due = text(document, "dueDate");
          const currency = text(document, "currency");
          const bill = {
            VendorRef: { value: vendor.Id },
            DocNumber: number,
            ...(issued === undefined ? {} : { TxnDate: issued }),
            ...(due === undefined ? {} : { DueDate: due }),
            ...(currency === undefined ? {} : { CurrencyRef: { value: currency } }),
            PrivateNote: `Entered by the assistant from ${document.fileName}, number ${full}. Not paid: review it before paying`.slice(0, 4000),
            // One line with the total, tax included: the tax codes of each company are its own.
            Line: [{ Amount: total, DetailType: "AccountBasedExpenseLineDetail", AccountBasedExpenseLineDetail: { AccountRef: { value: expenseAccountId } } }],
          };
          const requestid = createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 40);
          return createdSchema.parse(await send("POST", "bill", { requestid }, bill)).Bill.Id;
        },
        { holder: token(), clock, sleep },
      );
      return { externalId };
    },
  };
}
