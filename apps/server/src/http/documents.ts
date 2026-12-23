/** Documents of the business: send them, see what was read, correct, approve and download. */
import { AppError, type DocumentStatus, type ProcessedDocument, type TenantId } from "@ai-agents/contracts";
import { accuracy, toCsv, toJson } from "@ai-agents/documents";
import { z } from "zod";
import type { Documents, Runtime } from "../runtime.ts";
import { authorize } from "./auth.ts";
import type { AppContext, Routes } from "./routes.ts";
import * as answers from "./schemas.ts";

const STATUSES = ["received", "processing", "needs_review", "duplicate", "approved", "exported", "rejected", "failed"] as const satisfies readonly DocumentStatus[];

const uploadBody = z.object({
  /** One PDF, or the photos of one paper. */
  files: z.array(z.object({ name: z.string().min(1).max(300), content: z.base64() })).min(1).max(20),
  conversationId: z.string().min(1).max(100).optional(),
});
const listQuery = z.object({ status: z.enum(STATUSES).optional(), type: z.string().max(60).optional(), cursor: z.string().max(500).optional(), limit: z.coerce.number().int().min(1).max(200).optional() });
const exportQuery = z.object({ format: z.enum(["csv", "json"]).default("csv"), type: z.string().max(60).optional() });
const partQuery = z.object({ part: z.coerce.number().int().min(1).max(20).default(1) });
const uploaded = z.strictObject({ created: z.boolean(), document: answers.document });
const correctBody = z.object({
  /** With it, the change is refused when somebody else changed the document meanwhile. */
  revision: z.number().int().optional(),
  corrections: z.array(z.object({ field: z.string().min(1).max(100), value: z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]) })).min(1).max(500),
});
const note = z.string().trim().max(1000).optional();
const approveBody = z.object({ revision: z.number().int(), anyway: z.boolean().optional(), note });
const rejectBody = z.object({ note });
const typeBody = z.object({ type: z.string().min(1).max(60) });

export function documentRoutes(routes: Routes, runtime: Runtime, documents: Documents): void {
  const { storage } = runtime;
  const { reader, review } = documents;
  const who = async (context: AppContext, permission: "read" | "write" | "approve"): Promise<{ tenantId: TenantId; actor: string }> => authorize(runtime, context, permission);
  const notes = (value: string | undefined): { note?: string } => (value === undefined || value === "" ? {} : { note: value });

  routes.add({ method: "post", path: "/v1/documents", summary: "Takes a file in to be read", door: "staff", body: uploadBody, status: 202, answer: uploaded }, async (context, { body }) => {
    const { tenantId } = await who(context, "write");
    const { conversationId } = body;
    if (conversationId !== undefined && (await storage.forTenant(tenantId, (store) => store.conversations.get(conversationId))) === null) {
      throw new AppError("not_found", "There is no such conversation");
    }
    const { created, document } = await reader.receive(tenantId, {
      files: body.files.map(({ name, content }) => ({ name, content: new Uint8Array(Buffer.from(content, "base64")) })),
      ...(conversationId === undefined ? {} : { conversationId }),
    });
    return { created, document };
  });

  routes.add({ method: "get", path: "/v1/documents", summary: "Documents, latest first", door: "staff", query: listQuery, answer: answers.documentList }, async (context, { query }) => {
    const { tenantId } = await who(context, "read");
    const { status, type, cursor, limit } = query;
    return storage.documents.list(
      tenantId,
      { ...(status === undefined ? {} : { status }), ...(type === undefined ? {} : { type }) },
      { ...(cursor === undefined ? {} : { cursor }), ...(limit === undefined ? {} : { limit }) },
    );
  });

  // These two go before `:id`, which would take them for the id of a document.
  routes.add({ method: "get", path: "/v1/documents/accuracy", summary: "How often people had to change what was read, by field and by supplier", door: "staff" }, async (context) => {
    const { tenantId } = await who(context, "read");
    return accuracy(storage.documents, tenantId, reader.deps.definitions);
  });

  routes.add({ method: "get", path: "/v1/documents/export", summary: "The approved documents as CSV or JSON", door: "staff", query: exportQuery }, async (context, { query }) => {
    const { tenantId } = await who(context, "read");
    const approved: ProcessedDocument[] = [];
    let cursor: string | undefined;
    do {
      const page = await storage.documents.list(tenantId, query.type === undefined ? {} : { type: query.type }, { limit: 200, ...(cursor === undefined ? {} : { cursor }) });
      approved.push(...page.items.filter(({ status }) => status === "approved" || status === "exported"));
      cursor = page.nextCursor;
    } while (cursor !== undefined);
    const isCsv = query.format === "csv";
    return context.body(isCsv ? toCsv(approved, reader.deps.definitions) : toJson(approved, reader.deps.definitions), 200, {
      "content-type": isCsv ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="documents.${query.format}"`,
    });
  });

  routes.add({ method: "get", path: "/v1/documents/types", summary: "The types of documents and their fields, in order", door: "staff", answer: answers.documentTypes }, async (context) => {
    await who(context, "read");
    return {
      items: reader.deps.definitions.map(({ type, description, fields }) => ({
        type,
        description,
        fields: Object.entries(fields).map(([name, spec]) => ({
          name,
          kind: spec.kind,
          ...(spec.kind === "list" ? { columns: Object.entries(spec.columns).map(([column, { kind }]) => ({ name: column, kind })) } : {}),
        })),
      })),
    };
  });

  routes.add({ method: "get", path: "/v1/documents/:id/file", summary: "The file as it arrived. With ?part=2, the second photo", door: "staff", query: partQuery }, async (context, { query, param }) => {
    const { tenantId } = await who(context, "read");
    const record = await storage.documents.get(tenantId, param("id"));
    if (record === null) throw new AppError("not_found", "There is no such document");
    const parts = await storage.documents.parts(tenantId, record.fileId);
    const part = parts[query.part - 1];
    if (part === undefined) throw new AppError("not_found", "The file has no such part");
    return context.body(new Uint8Array(part.content), 200, {
      // The type was decided by its first bytes when it arrived, never by its name.
      "content-type": part.mediaType,
      "content-disposition": "inline",
      // Somebody else made this file: nothing in it may run as part of the panel.
      "content-security-policy": "default-src 'none'; sandbox",
      "x-document-parts": String(parts.length),
    });
  });

  routes.add({ method: "get", path: "/v1/documents/:id", summary: "One document: its fields, evidence, warnings and history", door: "staff", answer: answers.document }, async (context, { param }) => {
    const { tenantId } = await who(context, "read");
    const record = await storage.documents.get(tenantId, param("id"));
    if (record === null) throw new AppError("not_found", "There is no such document");
    return record.document;
  });

  routes.add({ method: "post", path: "/v1/documents/:id/fields", summary: "A person corrects what was read", door: "staff", body: correctBody, answer: answers.document }, async (context, { body, param }) => {
    const { tenantId, actor } = await who(context, "write");
    return review.correct(tenantId, param("id"), body.corrections, actor, body.revision);
  });

  routes.add({ method: "post", path: "/v1/documents/:id/approve", summary: "A person approves it, and it is sent on", door: "staff", body: approveBody, answer: answers.document }, async (context, { body, param }) => {
    const { tenantId, actor } = await who(context, "approve");
    return review.approve(tenantId, param("id"), { by: actor, revision: body.revision, ...(body.anyway === undefined ? {} : { anyway: body.anyway }), ...notes(body.note) });
  });

  routes.add({ method: "post", path: "/v1/documents/:id/reject", summary: "A person rejects it", door: "staff", body: rejectBody, answer: answers.document }, async (context, { body, param }) => {
    const { tenantId, actor } = await who(context, "approve");
    return review.reject(tenantId, param("id"), { by: actor, ...notes(body.note) });
  });

  routes.add({ method: "post", path: "/v1/documents/:id/type", summary: "A person says what type of document it is", door: "staff", body: typeBody, answer: answers.document }, async (context, { body, param }) => {
    const { tenantId, actor } = await who(context, "write");
    return review.setType(tenantId, param("id"), body.type, actor);
  });

  routes.add({ method: "post", path: "/v1/documents/:id/retry", summary: "Tries again the step that failed", door: "staff", answer: answers.document }, async (context, { param }) => {
    const { tenantId, actor } = await who(context, "write");
    return review.retry(tenantId, param("id"), actor);
  });
}
