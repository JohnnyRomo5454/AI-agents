import type { ProcessedDocument, TenantStore } from "@ai-agents/contracts";
import { json, readPage, type Tenant } from "./tenant.ts";

export function documentsOf(tenant: Tenant): TenantStore["documents"] {
  return {
    get: async (id) => {
      const { rows } = await tenant.query<{ document: ProcessedDocument }>(
        "select document from documents where tenant_id = $1 and id = $2",
        id,
      );
      return rows[0]?.document ?? null;
    },
    save: async (document) => {
      await tenant.query(
        `insert into documents (tenant_id, id, conversation_id, status, document, created_at)
         values ($1, $2, $3, $4, $5::jsonb, $6::timestamptz)
         on conflict (tenant_id, id) do update set
           conversation_id = excluded.conversation_id, status = excluded.status, document = excluded.document`,
        document.id,
        document.conversationId ?? null,
        document.status,
        json(document),
        document.createdAt,
      );
    },
    list: ({ status }, request) =>
      readPage(tenant, {
        select: "document",
        from: "documents",
        sortAt: "created_at",
        where: status === undefined ? [] : [{ column: "status", is: status }],
        request,
        map: ({ document }: { document: ProcessedDocument }) => document,
      }),
  };
}
