/** Every kind of document that the reader knows. A new one is one file here: docs/new-document-type.md. */
import type { DocumentType } from "@ai-agents/documents";
import { creditNote } from "./credit-note.ts";
import { intakeForm } from "./intake-form.ts";
import { invoice } from "./invoice.ts";
import { purchaseOrder } from "./purchase-order.ts";
import { serviceContract } from "./service-contract.ts";

export { creditNote, intakeForm, invoice, purchaseOrder, serviceContract };

// The typed rules of each one only see data that its own schema describes.
export const definitions = [invoice, creditNote, purchaseOrder, intakeForm, serviceContract] as unknown as readonly DocumentType[];
