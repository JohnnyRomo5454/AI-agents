-- The one thing that an administrator may have to do: Postgres does not let everybody create this extension.
create extension if not exists vector;

-- A document is its collection and its title: uploading the same one again is a new version of it.
create table knowledge_documents (
  tenant_id text not null references tenants,
  id text not null,
  collection text not null check (collection <> ''),
  title text not null check (title <> ''),
  latest_version integer not null,
  -- The one that answers. It changes in one step, when the new one is ready.
  live_version integer,
  created_at timestamptz not null,
  primary key (tenant_id, id),
  unique (tenant_id, collection, title)
);
select isolate_by_tenant('knowledge_documents', 'select, insert, update, delete');
create index knowledge_documents_latest on knowledge_documents (tenant_id, created_at, id);

create table knowledge_versions (
  tenant_id text not null,
  document_id text not null,
  version integer not null,
  type text not null,
  content_hash text not null,
  content bytea not null,
  status text not null check (status in ('queued', 'processing', 'ready', 'failed')),
  error text,
  warnings jsonb not null default '[]',
  valid_until timestamptz,
  updated_at timestamptz not null,
  primary key (tenant_id, document_id, version),
  foreign key (tenant_id, document_id) references knowledge_documents on delete cascade
);
select isolate_by_tenant('knowledge_versions', 'select, insert, update, delete');

create table knowledge_chunks (
  tenant_id text not null,
  id text not null,
  document_id text not null,
  document_version integer not null,
  position integer not null,
  text text not null,
  heading_path text not null,
  locator text not null,
  -- Of what the vector is made from. The same text is paid for once.
  text_hash text not null,
  words tsvector not null,
  primary key (tenant_id, id),
  unique (tenant_id, document_id, document_version, position),
  foreign key (tenant_id, document_id, document_version) references knowledge_versions on delete cascade
);
select isolate_by_tenant('knowledge_chunks', 'select, insert, delete');
create index knowledge_chunks_text on knowledge_chunks (tenant_id, text_hash);

-- Apart from the chunks, so the vectors of two models can live together while one replaces the other.
create table knowledge_vectors (
  tenant_id text not null,
  chunk_id text not null,
  model text not null,
  embedding vector not null,
  primary key (tenant_id, chunk_id, model),
  foreign key (tenant_id, chunk_id) references knowledge_chunks on delete cascade
);
select isolate_by_tenant('knowledge_vectors', 'select, insert, delete');

-- The model whose vectors answer today.
create table knowledge_models (
  tenant_id text primary key references tenants,
  model text not null
);
select isolate_by_tenant('knowledge_models', 'select, insert, update');

-- Everything is indexed as English and as Spanish: customers mix them, and documents too. The text arrives without accents.
create function knowledge_words(p_text text) returns tsvector
language sql immutable as $$
  select to_tsvector('pg_catalog.english', p_text) || to_tsvector('pg_catalog.spanish', p_text)
$$;
create function knowledge_query(p_word text) returns tsquery
language sql immutable as $$
  select plainto_tsquery('pg_catalog.english', p_word) || plainto_tsquery('pg_catalog.spanish', p_word)
$$;
