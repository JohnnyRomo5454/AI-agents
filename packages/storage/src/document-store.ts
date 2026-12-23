import { AppError, type DocumentChange, type DocumentPart, type DocumentRecord, type DocumentStore, type ProcessedDocument, type TenantId } from "@ai-agents/contracts";
import { jobsOf } from "./jobs.ts";
import { json, nowOf, readPage, type Tenant } from "./tenant.ts";

type Run = <T>(tenantId: TenantId, work: (tenant: Tenant) => Promise<T>) => Promise<T>;

interface Row {
  document: ProcessedDocument;
  file_id: string;
  work: unknown;
}

const toRecord = ({ document, file_id, work }: Row): DocumentRecord => ({ document, fileId: file_id, work });

/** `lock` keeps everybody else away until the transaction ends. */
async function read(tenant: Tenant, id: string, lock = ""): Promise<DocumentRecord | null> {
  // Documents saved without a file are not part of this process.
  const { rows } = await tenant.query<Row>(`select document, file_id, work from documents where tenant_id = $1 and id = $2 and file_id is not null ${lock}`, id);
  return rows[0] === undefined ? null : toRecord(rows[0]);
}

async function insert(tenant: Tenant, fileId: string, { document, work }: { document: ProcessedDocument; work: unknown }): Promise<boolean> {
  const { count } = await tenant.query(
    `insert into documents (tenant_id, id, conversation_id, status, document, created_at, file_id, work, type)
     values ($1, $2, $3, $4, $5::jsonb, $6::timestamptz, $7, $8::jsonb, $9)
     on conflict (tenant_id, id) do nothing`,
    document.id,
    document.conversationId ?? null,
    document.status,
    json(document),
    document.createdAt,
    fileId,
    json(work),
    document.type,
  );
  return count > 0;
}

async function save(tenant: Tenant, record: DocumentRecord, change: DocumentChange): Promise<void> {
  const { document, work, jobs = [], add = [] } = change;
  // Whose it is does not change: without this, deleting a person could miss it.
  const { conversationId } = record.document;
  await tenant.query(
    "update documents set status = $3, document = $4::jsonb, work = $5::jsonb, type = $6 where tenant_id = $1 and id = $2",
    record.document.id,
    document.status,
    json({ ...document, id: record.document.id, createdAt: record.document.createdAt, ...(conversationId === undefined ? {} : { conversationId }) }),
    json(work),
    document.type,
  );
  for (const other of add) await insert(tenant, record.fileId, { ...other, document: { ...other.document, ...(conversationId === undefined ? {} : { conversationId }) } });
  for (const job of jobs) await jobsOf(tenant).enqueue({ ...job, ...(conversationId === undefined ? {} : { conversationId }) });
}

export function documentStoreIn(run: Run): DocumentStore {
  return {
    receive: (tenantId, { fileId, parts }, record) =>
      run(tenantId, async (tenant) => {
        const { conversationId } = record.document;
        const { count } = await tenant.query(
          `insert into document_files (tenant_id, id, conversation_id, created_at) values ($1, $2, $3, $4::timestamptz)
           on conflict (tenant_id, id) do nothing`,
          fileId,
          conversationId ?? null,
          nowOf(tenant),
        );
        if (count > 0) {
          for (const [index, { name, mediaType, content }] of parts.entries()) {
            await tenant.query(
              "insert into document_parts (tenant_id, file_id, part, name, media_type, content) values ($1, $2, $3::int, $4, $5, $6)",
              fileId,
              index,
              name,
              mediaType,
              content,
            );
          }
        }
        const created = await insert(tenant, fileId, record);
        if (created) {
          for (const job of record.jobs) await jobsOf(tenant).enqueue({ ...job, ...(conversationId === undefined ? {} : { conversationId }) });
        }
        const saved = await read(tenant, record.document.id);
        if (saved === null) throw new AppError("conflict", "That id belongs to another document");
        return { created, record: saved };
      }),

    parts: (tenantId, fileId) =>
      run(tenantId, async (tenant) => {
        const { rows } = await tenant.query<{ name: string; media_type: DocumentPart["mediaType"]; content: Uint8Array }>(
          "select name, media_type, content from document_parts where tenant_id = $1 and file_id = $2 order by part",
          fileId,
        );
        return rows.map(({ name, media_type, content }) => ({ name, mediaType: media_type, content: new Uint8Array(content) }));
      }),

    get: (tenantId, documentId) => run(tenantId, (tenant) => read(tenant, documentId)),

    change: (tenantId, documentId, change) =>
      run(tenantId, async (tenant) => {
        const record = await read(tenant, documentId, "for update");
        if (record === null) throw new AppError("not_found", "There is no such document");
        const next = change(record);
        if (next === null) return record;
        await save(tenant, record, next);
        return (await read(tenant, documentId)) ?? record;
      }),

    list: (tenantId, { status, type }, request) =>
      run(tenantId, (tenant) =>
        readPage(tenant, {
          select: "document",
          from: "documents",
          sortAt: "created_at",
          where: [...(status === undefined ? [] : [{ column: "status", is: status }]), ...(type === undefined ? [] : [{ column: "type", is: type }]), "file_id is not null"],
          request,
          map: ({ document }: { document: ProcessedDocument }) => document,
        }),
      ),

    claim: (tenantId, key, documentId) =>
      run(tenantId, async (tenant) => {
        await tenant.query("insert into document_keys (tenant_id, key, document_id) values ($1, $2, $3) on conflict (tenant_id, key) do nothing", key, documentId);
        // The same statement that could not insert waited for the other one to end, so it is seen here.
        const { rows } = await tenant.query<{ document_id: string }>("select document_id from document_keys where tenant_id = $1 and key = $2", key);
        return rows[0]?.document_id ?? documentId;
      }),

    owner: (tenantId, key) =>
      run(tenantId, async (tenant) => {
        const { rows } = await tenant.query<{ document_id: string }>("select document_id from document_keys where tenant_id = $1 and key = $2", key);
        return rows[0]?.document_id ?? null;
      }),

    release: (tenantId, documentId) =>
      run(tenantId, async (tenant) => {
        await tenant.query("delete from document_keys where tenant_id = $1 and document_id = $2", documentId);
      }),
  };
}
