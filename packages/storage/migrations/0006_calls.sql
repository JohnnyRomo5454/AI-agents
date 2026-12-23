-- Phone calls. Each one is also a conversation, where its transcript is kept as messages.
create table calls (
  tenant_id text not null,
  -- The one of the voice platform.
  id text not null,
  conversation_id text not null,
  from_number text not null,
  to_number text not null,
  started_at timestamptz not null,
  ending jsonb,
  report jsonb,
  lead_id text,
  primary key (tenant_id, id),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade
);
select isolate_by_tenant('calls', 'select, insert, update, delete');
create index calls_conversation on calls (tenant_id, conversation_id);

-- What the voice model asked for, once each, and what it was answered.
create table call_requests (
  tenant_id text not null,
  call_id text not null,
  id text not null,
  conversation_id text not null,
  tool text not null,
  input jsonb not null,
  at timestamptz not null,
  turn integer not null,
  report jsonb,
  finished_at timestamptz,
  is_late boolean not null default false,
  seq bigint generated always as identity,
  primary key (tenant_id, call_id, id),
  foreign key (tenant_id, call_id) references calls on delete cascade,
  foreign key (tenant_id, conversation_id) references conversations on delete cascade
);
select isolate_by_tenant('call_requests', 'select, insert, update, delete');
create index call_requests_conversation on call_requests (tenant_id, conversation_id);

-- To find what to delete when a person asks for it: in a call, the person is a phone.
create index conversations_voice_phone on conversations (tenant_id, (customer ->> 'phone')) where channel = 'voice';
