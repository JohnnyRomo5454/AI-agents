/* What a contract says, as data: parties, dates and money. It is not legal advice and reads no clause beyond them. */
import { defineDocument } from "@ai-agents/documents";
import { normal } from "./shared.ts";

export interface ServiceContract {
  provider: string | null;
  client: string | null;
  number: string | null;
  startDate: string | null;
  endDate: string | null;
  autoRenews: boolean | null;
  renewalMonths: number | null;
  amount: number | null;
  currency: string | null;
  noticeDays: number | null;
}

const DAY_MS = 24 * 60 * 60_000;

export const serviceContract = defineDocument<ServiceContract>({
  type: "service-contract",
  version: 1,
  description: "A contract for a service that goes on for a time: parties, start and end, renewal, fee",
  fields: {
    provider: { kind: "text", description: "Who does the work", labels: ["provider", "service provider", "proveedor", "prestador"] },
    client: { kind: "text", description: "Who pays for it", labels: ["client", "customer", "cliente"] },
    number: { kind: "code", description: "Number of the contract", optional: true, labels: ["contract no", "agreement no", "contrato no"] },
    startDate: { kind: "date", description: "Day it starts", labels: ["start date", "effective date", "fecha de inicio"] },
    endDate: { kind: "date", description: "Day it ends", labels: ["end date", "expiry date", "fecha de término", "fecha de fin"] },
    autoRenews: { kind: "yesNo", description: "The sentence that says whether it renews by itself", labels: ["renew", "renews", "renewal", "renewed", "renueva", "renovará", "renovación", "prorroga"] },
    renewalMonths: { kind: "number", description: "Months of each renewal", optional: true, labels: ["renewal term", "plazo de renovación"] },
    amount: { kind: "money", description: "Fee", labels: ["fee", "cuota", "honorarios"] },
    currency: { kind: "currency", description: "Currency of the fee", labels: ["currency", "moneda", "fee", "cuota"] },
    noticeDays: { kind: "number", description: "Days of notice to stop the renewal", optional: true, labels: ["notice", "notice period", "preaviso", "aviso"] },
  },
  amountField: "amount",
  supplierField: "provider",
  rules: [
    { id: "dates", fields: ["startDate", "endDate"], check: ({ startDate, endDate }) => startDate === null || endDate === null || endDate > startDate || "It ends before it starts" },
    { id: "notice", fields: ["noticeDays"], check: ({ noticeDays }) => noticeDays === null || (Number.isInteger(noticeDays) && noticeDays >= 0 && noticeDays <= 366) || "That is not a number of days of notice" },
  ],
  duplicateKey: ({ provider, client, startDate }) => (provider === null || client === null || startDate === null ? null : `${normal(provider)}|${normal(client)}|${startDate}`),
  derive: ({ endDate, noticeDays, autoRenews }): Record<string, string> =>
    autoRenews === true && endDate !== null && noticeDays !== null ? { lastDayToGiveNotice: new Date(Date.parse(endDate) - noticeDays * DAY_MS).toISOString().slice(0, 10) } : {},
});
