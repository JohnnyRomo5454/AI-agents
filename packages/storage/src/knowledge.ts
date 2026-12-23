import { AppError, type Chunk, type ChunkMatch, type KnowledgeStore, type SourceDocument, type SourceType } from "@ai-agents/contracts";
import { iso, json, nowOf, plainText, readPage, withoutNulls, type Tenant } from "./tenant.ts";

interface DocumentRow {
  id: string;
  collection: string;
  title: string;
  type: SourceType;
  content_hash: string;
  version: number;
  live_version: number | null;
  status: SourceDocument["status"];
  error: string | null;
  warnings: string[];
  updated_at: Date;
  valid_until: Date | null;
}

/** A document is shown as its latest version. */
const DOCUMENTS = `(
  select d.tenant_id, d.id, d.collection, d.title, d.live_version, d.created_at,
         v.type, v.content_hash, v.version, v.status, v.error, v.warnings, v.updated_at, v.valid_until
  from knowledge_documents d
  join knowledge_versions v on v.tenant_id = d.tenant_id and v.document_id = d.id and v.version = d.latest_version
) documents`;

const toDocument = (row: DocumentRow): SourceDocument =>
  withoutNulls({
    id: row.id,
    collection: row.collection,
    title: row.title,
    type: row.type,
    contentHash: row.content_hash,
    version: row.version,
    liveVersion: row.live_version,
    status: row.status,
    error: row.error,
    warnings: row.warnings.length === 0 ? null : row.warnings,
    updatedAt: iso(row.updated_at),
    validUntil: row.valid_until === null ? null : iso(row.valid_until),
  });

interface ChunkRow {
  id: string;
  document_id: string;
  document_version: number;
  position: number;
  text: string;
  heading_path: string;
  locator: string;
}

const CHUNK = "c.id, c.document_id, c.document_version, c.position, c.text, c.heading_path, c.locator";

const toChunk = (row: ChunkRow): Chunk => ({
  id: row.id,
  documentId: row.document_id,
  documentVersion: row.document_version,
  text: row.text,
  headingPath: row.heading_path,
  locator: row.locator,
  position: row.position,
});

const toVector = (vector: readonly number[]): string => `[${vector.join(",")}]`;

/** Chunks of a tenant that answer now, whatever their collection and date. */
const LIVE = `exists (
  select 1 from knowledge_documents d
  where d.tenant_id = c.tenant_id and d.id = c.document_id and d.live_version = c.document_version
)`;
const LACKS_VECTOR = "not exists (select 1 from knowledge_vectors v where v.tenant_id = c.tenant_id and v.chunk_id = c.id and v.model = $2)";

/**
 * Every chunk that this search may use is compared: no vector index, so none is lost. An approximate index looks
 * for the nearest of all the tenants and filters afterwards, and a small tenant would get few results or none.
 */
const SEARCH = `
  with eligible as materialized (
    select c.id, d.title, v.updated_at, c.words
    from knowledge_documents d
    join knowledge_versions v on v.tenant_id = d.tenant_id and v.document_id = d.id and v.version = d.live_version
    join knowledge_chunks c on c.tenant_id = d.tenant_id and c.document_id = d.id and c.document_version = d.live_version
    where d.tenant_id = $1 and d.collection = any ($2::text[]) and (v.valid_until is null or v.valid_until > $3::timestamptz)
  ),
  asked as materialized (
    select knowledge_query(word) as query, weight, n
    from unnest($4::text[], $5::float8[]) with ordinality as asked (word, weight, n)
  ),
  found as materialized (
    select a.n, e.id from asked a join eligible e on e.words @@ a.query
  ),
  weighed as (
    select a.n, a.weight * ln(1 + (select count(*) from eligible) / (count(f.id) + 0.5)) as weight
    from asked a left join found f on f.n = a.n
    where numnode(a.query) > 0
    group by a.n, a.weight
  ),
  covered as (
    select f.id, sum(w.weight) / nullif((select sum(weight) from weighed), 0) as coverage
    from found f join weighed w on w.n = f.n
    group by f.id
  ),
  compared as (
    select e.id, e.title, e.updated_at, coalesce(c.coverage, 0) as coverage, 1 - (v.embedding <=> $6::vector) as similarity
    from eligible e
    join knowledge_vectors v on v.tenant_id = $1 and v.chunk_id = e.id and v.model = $7
    left join covered c on c.id = e.id
  ),
  ranked as (
    select *,
      row_number() over (order by similarity desc, id) as vector_rank,
      row_number() over (order by coverage desc, similarity desc, id) as word_rank
    from compared
  )
  select ${CHUNK}, r.title, r.updated_at, r.similarity::float8, r.coverage::float8, r.vector_rank::int, r.word_rank::int
  from ranked r
  join knowledge_chunks c on c.tenant_id = $1 and c.id = r.id
  where r.vector_rank <= $8::int or (r.word_rank <= $8::int and r.coverage > 0)
  order by r.vector_rank`;

export function knowledgeOf(tenant: Tenant): KnowledgeStore {
  const get = async (id: string): Promise<SourceDocument | null> => {
    const { rows } = await tenant.query<DocumentRow>(`select * from ${DOCUMENTS} where tenant_id = $1 and id = $2`, id);
    return rows[0] === undefined ? null : toDocument(rows[0]);
  };

  /** Puts in line whoever changes this document. */
  const lock = async (id: string): Promise<{ latest: number; live: number | null } | undefined> => {
    const { rows } = await tenant.query<{ latest: number; live: number | null }>(
      "select latest_version as latest, live_version as live from knowledge_documents where tenant_id = $1 and id = $2 for update",
      id,
    );
    return rows[0];
  };

  /** Only the version that answers and the latest one are useful. */
  const deleteOldVersions = async (id: string, live: number | null, latest: number): Promise<void> => {
    await tenant.query(
      "delete from knowledge_versions where tenant_id = $1 and document_id = $2 and version <> $3::int and version is distinct from $4::int",
      id,
      latest,
      live,
    );
  };

  return {
    get,

    add: async ({ collection, title, type, contentHash, content, validUntil }) => {
      const now = nowOf(tenant);
      const { rows } = await tenant.query<{ id: string; latest_version: number; live_version: number | null }>(
        // The update changes nothing: it locks the document, so two uploads at the same time go one after another.
        `insert into knowledge_documents (tenant_id, id, collection, title, latest_version, created_at)
         values ($1, $2, $3, $4, 0, $5::timestamptz)
         on conflict (tenant_id, collection, title) do update set title = excluded.title
         returning id, latest_version, live_version`,
        tenant.newId("doc"),
        collection,
        title,
        now,
      );
      const [row] = rows;
      if (row === undefined) throw new AppError("internal", "The document was not saved");
      const { id } = row;
      const { count: isHere } = await tenant.query(
        `update knowledge_versions set valid_until = $4::timestamptz
         where tenant_id = $1 and document_id = $2 and version = $3::int and content_hash = $5 and type = $6 and status <> 'failed'`,
        id,
        row.latest_version,
        validUntil ?? null,
        contentHash,
        type,
      );
      if (isHere === 0) {
        const version = row.latest_version + 1;
        await tenant.query(
          `insert into knowledge_versions (tenant_id, document_id, version, type, content_hash, content, status, valid_until, updated_at)
           values ($1, $2, $3::int, $4, $5, $6::bytea, 'queued', $7::timestamptz, $8::timestamptz)`,
          id,
          version,
          type,
          contentHash,
          content,
          validUntil ?? null,
          now,
        );
        await tenant.query("update knowledge_documents set latest_version = $3::int where tenant_id = $1 and id = $2", id, version);
        await deleteOldVersions(id, row.live_version, version);
      }
      const document = await get(id);
      if (document === null) throw new AppError("internal", "The document was not saved");
      return { document, created: isHere === 0 };
    },

    list: ({ collection }, request) =>
      readPage(tenant, {
        select: "*",
        from: DOCUMENTS,
        sortAt: "created_at",
        where: collection === undefined ? [] : [{ column: "collection", is: collection }],
        request,
        map: toDocument,
      }),

    remove: async (documentId) => {
      await tenant.query("delete from knowledge_documents where tenant_id = $1 and id = $2", documentId);
    },

    open: async (documentId, version) => {
      const { rows } = await tenant.query<{ content: Uint8Array }>(
        `update knowledge_versions v set status = 'processing' from knowledge_documents d
         where v.tenant_id = $1 and v.document_id = $2 and v.version = $3::int and v.status <> 'ready'
           and d.tenant_id = $1 and d.id = v.document_id and d.latest_version = v.version
         returning v.content`,
        documentId,
        version,
      );
      const document = await get(documentId);
      if (rows[0] === undefined || document === null) return null;
      const { rows: counted } = await tenant.query<{ chunks: number }>(
        "select count(*)::int as chunks from knowledge_chunks where tenant_id = $1 and document_id = $2 and document_version = $3::int",
        documentId,
        version,
      );
      return { document, content: rows[0].content, chunks: counted[0]?.chunks ?? 0 };
    },

    saveChunks: async (documentId, version, chunks, warnings) => {
      if ((await lock(documentId))?.latest !== version) return;
      await tenant.query(
        `insert into knowledge_chunks
           (tenant_id, id, document_id, document_version, position, text, heading_path, locator, text_hash, words)
         select $1, n.id, $2, $3::int, n.position::int, n.text, n.heading_path, n.locator, n.text_hash, knowledge_words(n.words)
         from unnest($4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[])
           with ordinality as n (id, text, heading_path, locator, text_hash, words, position)
         on conflict (tenant_id, document_id, document_version, position) do nothing`,
        documentId,
        version,
        chunks.map(() => tenant.newId("chunk")),
        chunks.map(({ text }) => plainText(text)),
        chunks.map(({ headingPath }) => plainText(headingPath)),
        chunks.map(({ locator }) => plainText(locator)),
        chunks.map(({ textHash }) => textHash),
        chunks.map(({ words }) => plainText(words)),
      );
      await tenant.query(
        "update knowledge_versions set warnings = $4::jsonb where tenant_id = $1 and document_id = $2 and version = $3::int",
        documentId,
        version,
        json(warnings),
      );
    },

    fail: async (documentId, version, error) => {
      await tenant.query(
        `update knowledge_versions set status = 'failed', error = $4
         where tenant_id = $1 and document_id = $2 and version = $3::int and status <> 'ready'`,
        documentId,
        version,
        plainText(error),
      );
      // What it left half done answers nothing.
      await tenant.query(
        `delete from knowledge_chunks c
         where c.tenant_id = $1 and c.document_id = $2 and c.document_version = $3::int and not ${LIVE}`,
        documentId,
        version,
      );
    },

    publish: async (documentId, version) => {
      // The model cannot change in the middle.
      const { rows } = await tenant.query<{ model: string }>("select model from knowledge_models where tenant_id = $1 for share");
      const versions = await lock(documentId);
      // Removed, or a newer one is on its way: there is nothing else to do with this one.
      if (versions?.latest !== version) return true;
      const { count } = await tenant.query(
        `select 1 from knowledge_chunks c where c.tenant_id = $1 and ${LACKS_VECTOR} and c.document_id = $3 and c.document_version = $4::int limit 1`,
        rows[0]?.model ?? null,
        documentId,
        version,
      );
      if (count > 0) return false;
      await tenant.query("update knowledge_documents set live_version = $3::int where tenant_id = $1 and id = $2", documentId, version);
      await tenant.query(
        "update knowledge_versions set status = 'ready', error = null where tenant_id = $1 and document_id = $2 and version = $3::int",
        documentId,
        version,
      );
      await deleteOldVersions(documentId, version, version);
      return true;
    },

    withoutVector: async (model, of, limit) => {
      const isLive = of === "live";
      const scope = isLive ? LIVE : "c.document_id = $3 and c.document_version = $4::int";
      const params = isLive ? [] : [of.documentId, of.version];
      await tenant.query(
        `insert into knowledge_vectors (tenant_id, chunk_id, model, embedding)
         select distinct on (c.id) $1, c.id, $2, v.embedding
         from knowledge_chunks c
         join knowledge_chunks same on same.tenant_id = c.tenant_id and same.text_hash = c.text_hash
         join knowledge_vectors v on v.tenant_id = same.tenant_id and v.chunk_id = same.id and v.model = $2
         where c.tenant_id = $1 and ${LACKS_VECTOR} and ${scope}
         on conflict do nothing`,
        model,
        ...params,
      );
      const { rows } = await tenant.query<ChunkRow>(
        `select ${CHUNK} from knowledge_chunks c
         where c.tenant_id = $1 and ${LACKS_VECTOR} and ${scope} order by c.document_id, c.position limit ${Math.trunc(limit)}`,
        model,
        ...params,
      );
      return rows.map(toChunk);
    },

    saveVectors: async (model, vectors) => {
      // Joined with the chunks: the ones removed in the meantime are left out.
      await tenant.query(
        `insert into knowledge_vectors (tenant_id, chunk_id, model, embedding)
         select $1, c.id, $2, n.vector::vector
         from unnest($3::text[], $4::text[]) as n (id, vector)
         join knowledge_chunks c on c.tenant_id = $1 and c.id = n.id
         on conflict do nothing`,
        model,
        vectors.map(({ chunkId }) => chunkId),
        vectors.map(({ vector }) => toVector(vector)),
      );
    },

    activeModel: async (first) => {
      await tenant.query("insert into knowledge_models (tenant_id, model) values ($1, $2) on conflict (tenant_id) do nothing", first);
      const { rows } = await tenant.query<{ model: string }>("select model from knowledge_models where tenant_id = $1");
      return rows[0]?.model ?? first;
    },

    activate: async (model) => {
      // Whoever is publishing a document finishes first, and whoever comes later sees the new model.
      await tenant.query("select 1 from knowledge_models where tenant_id = $1 for update");
      const { count } = await tenant.query(`select 1 from knowledge_chunks c where c.tenant_id = $1 and ${LACKS_VECTOR} and ${LIVE} limit 1`, model);
      if (count > 0) return false;
      await tenant.query("update knowledge_models set model = $2 where tenant_id = $1", model);
      await tenant.query("delete from knowledge_vectors where tenant_id = $1 and model <> $2", model);
      return true;
    },

    search: async ({ collections, model, vector, words, limit }) => {
      const { rows } = await tenant.query<
        ChunkRow & { title: string; updated_at: Date; similarity: number; coverage: number; vector_rank: number; word_rank: number }
      >(
        SEARCH,
        collections,
        nowOf(tenant),
        words.map(({ word }) => plainText(word)),
        words.map(({ weight }) => weight),
        toVector(vector),
        model,
        limit,
      );
      return rows.map(
        (row): ChunkMatch => ({
          chunk: toChunk(row),
          title: row.title,
          updatedAt: iso(row.updated_at),
          similarity: row.similarity,
          coverage: row.coverage,
          ...(row.vector_rank <= limit ? { vectorRank: row.vector_rank } : {}),
          ...(row.word_rank <= limit && row.coverage > 0 ? { wordRank: row.word_rank } : {}),
        }),
      );
    },
  };
}
