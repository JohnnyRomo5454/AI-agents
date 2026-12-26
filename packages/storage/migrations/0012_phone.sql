-- What the phone of a business needs besides its calls: how much it was used, and the texts that customers agreed to.

-- The minutes of a month, and the calls of a week.
create index calls_started on calls (tenant_id, started_at);

-- What the team was last told about a call, as a hash. When the record says something else later, it is a correction.
alter table calls add column told text;

-- How the line of a business was left. It is written here because the platform is only asked when something changes.
create table phone_lines (
  tenant_id text primary key references tenants,
  -- Its calls go to this phone and not to the assistant: the month reached its limit.
  passes_to text,
  -- The last month, as "2026-12", in which the team was told each thing.
  warned_for text,
  reached_for text
);
select isolate_by_tenant('phone_lines', 'select, insert, update');

-- One text to a customer: they called and nobody could help them, they have a visit, or they had one. It dies with the
-- call that it comes from.
create table customer_texts (
  tenant_id text not null,
  -- Also the key against repeats.
  id text not null,
  conversation_id text not null,
  -- A hash of the phone: enough to know whether that person was already written to.
  contact text not null,
  kind text not null check (kind in ('missed_call', 'reminder', 'review')),
  -- sending: it was about to leave. unknown: nobody knows whether it did, so it is not sent again.
  status text not null check (status in ('sending', 'sent', 'unknown', 'refused')),
  external_id text,
  at timestamptz not null,
  primary key (tenant_id, id),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade
);
select isolate_by_tenant('customer_texts', 'select, insert, update, delete');
create index customer_texts_contact on customer_texts (tenant_id, contact, kind, at);
create index customer_texts_conversation on customer_texts (tenant_id, conversation_id);

-- The visits whose customer said yes to texts about them. Without a row here, nobody is written to about a visit.
create table visit_texts (
  tenant_id text not null,
  -- The code of the visit in the calendar.
  visit text not null,
  -- The call in which they said it.
  conversation_id text not null,
  at timestamptz not null,
  primary key (tenant_id, visit),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade
);
select isolate_by_tenant('visit_texts', 'select, insert, update, delete');
create index visit_texts_conversation on visit_texts (tenant_id, conversation_id);

-- Who asked for no more texts. It is kept when everything else about them is deleted: otherwise they would be written to
-- again. It is only a hash.
create table text_opt_outs (
  tenant_id text not null references tenants,
  contact text not null,
  at timestamptz not null,
  primary key (tenant_id, contact)
);
select isolate_by_tenant('text_opt_outs', 'select, insert, delete');
