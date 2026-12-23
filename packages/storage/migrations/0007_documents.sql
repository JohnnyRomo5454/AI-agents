-- The files of documents. They stay while the person does, so every step of the process can read them again.
create table document_files (
  tenant_id text not null references tenants,
  id text not null,
  conversation_id text,
  created_at timestamptz not null,
  primary key (tenant_id, id),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade
);
select isolate_by_tenant('document_files', 'select, insert, delete');
create index document_files_conversation on document_files (tenant_id, conversation_id);
create index document_files_latest on document_files (tenant_id, created_at, id);

create table document_parts (
  tenant_id text not null,
  file_id text not null,
  part integer not null,
  name text not null,
  media_type text not null,
  content bytea not null,
  primary key (tenant_id, file_id, part),
  foreign key (tenant_id, file_id) references document_files on delete cascade
);
select isolate_by_tenant('document_parts', 'select, insert, delete');

alter table documents add column file_id text, add column work jsonb, add column type text;
alter table documents add foreign key (tenant_id, file_id) references document_files on delete cascade;
create index documents_file on documents (tenant_id, file_id);

-- What identifies a document, such as supplier and invoice number. The first one owns it.
create table document_keys (
  tenant_id text not null,
  key text not null,
  document_id text not null,
  primary key (tenant_id, key),
  foreign key (tenant_id, document_id) references documents on delete cascade
);
select isolate_by_tenant('document_keys', 'select, insert, delete');
create index document_keys_document on document_keys (tenant_id, document_id);
