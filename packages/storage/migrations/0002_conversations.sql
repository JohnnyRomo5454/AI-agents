create table agents (
  tenant_id text not null references tenants,
  id text not null,
  latest_version integer not null,
  primary key (tenant_id, id)
);
select isolate_by_tenant('agents', 'select, insert, update');

-- A version never changes: there is no privilege to update or delete one.
create table agent_versions (
  tenant_id text not null,
  agent_id text not null,
  version integer not null,
  blueprint jsonb not null,
  created_at timestamptz not null,
  primary key (tenant_id, agent_id, version),
  foreign key (tenant_id, agent_id) references agents
);
select isolate_by_tenant('agent_versions', 'select, insert');

create table conversations (
  tenant_id text not null,
  id text not null,
  channel text not null,
  channel_user_id text not null check (channel_user_id <> ''),
  agent_id text not null,
  agent_version integer not null,
  customer jsonb not null,
  language text not null,
  status text not null check (status in ('ai', 'waiting_human', 'human', 'closed')),
  handoff_reason text,
  pending_approval jsonb,
  created_at timestamptz not null,
  last_message_at timestamptz not null,
  primary key (tenant_id, id),
  foreign key (tenant_id, agent_id, agent_version) references agent_versions
);
select isolate_by_tenant('conversations', 'select, insert, update, delete');
-- Two first messages at the same time must not open two conversations.
create unique index conversations_one_open on conversations (tenant_id, channel, channel_user_id) where status <> 'closed';
create index conversations_person on conversations (tenant_id, channel, channel_user_id);
create index conversations_latest on conversations (tenant_id, last_message_at, id);
create index conversations_status on conversations (tenant_id, status, last_message_at, id);

-- What belongs to a conversation disappears with it: that is what makes deleting a person reliable.
-- `seq` keeps the order of arrival, because two rows can have the same time.
create table messages (
  tenant_id text not null,
  id text not null,
  conversation_id text not null,
  channel text not null,
  author text not null check (author in ('customer', 'agent', 'staff', 'system')),
  text text not null,
  citations jsonb not null,
  external_id text,
  run_id text,
  created_at timestamptz not null,
  seq bigint generated always as identity,
  primary key (tenant_id, id),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade
);
select isolate_by_tenant('messages', 'select, insert, delete');
create unique index messages_external on messages (tenant_id, channel, external_id);
create index messages_order on messages (tenant_id, conversation_id, seq);

create table history (
  tenant_id text not null,
  conversation_id text not null,
  key text not null,
  messages jsonb not null,
  created_at timestamptz not null,
  seq bigint generated always as identity,
  primary key (tenant_id, conversation_id, key),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade
);
select isolate_by_tenant('history', 'select, insert, delete');
create index history_order on history (tenant_id, conversation_id, seq);

create table actions (
  tenant_id text not null,
  key text not null,
  conversation_id text not null,
  run_id text not null,
  tool text not null,
  input jsonb not null,
  -- null: it started and nobody knows how it ended.
  outcome jsonb,
  started_at timestamptz not null,
  finished_at timestamptz,
  seq bigint generated always as identity,
  primary key (tenant_id, key),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade,
  check ((outcome is null) = (finished_at is null))
);
select isolate_by_tenant('actions', 'select, insert, update, delete');
create index actions_order on actions (tenant_id, conversation_id, seq);
create index actions_open on actions (tenant_id, started_at, key) where outcome is null;

create table trace_steps (
  tenant_id text not null,
  conversation_id text not null,
  run_id text not null,
  index integer not null,
  kind text not null,
  name text not null,
  started_at timestamptz not null,
  ms integer not null,
  ok boolean not null,
  usage jsonb,
  cost_usd numeric(14, 8),
  detail jsonb not null,
  seq bigint generated always as identity,
  primary key (tenant_id, seq),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade
);
select isolate_by_tenant('trace_steps', 'select, insert, delete');
create index trace_steps_conversation on trace_steps (tenant_id, conversation_id, seq);

create table documents (
  tenant_id text not null references tenants,
  id text not null,
  conversation_id text,
  status text not null,
  document jsonb not null,
  created_at timestamptz not null,
  primary key (tenant_id, id),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade
);
select isolate_by_tenant('documents', 'select, insert, update, delete');
create index documents_conversation on documents (tenant_id, conversation_id);
create index documents_latest on documents (tenant_id, created_at, id);
create index documents_status on documents (tenant_id, status, created_at, id);

-- What was spent, for reports. It has nothing about any person, so it stays when a conversation is deleted.
create table costs (
  tenant_id text not null references tenants,
  seq bigint generated always as identity,
  run_id text,
  kind text not null,
  provider text not null,
  model text not null,
  cost_usd numeric(14, 8) not null check (cost_usd >= 0),
  at timestamptz not null,
  primary key (tenant_id, seq)
);
select isolate_by_tenant('costs', 'select, insert');
create index costs_time on costs (tenant_id, at);

-- What can still be spent today: one row per day, so its lock puts simultaneous runs in line.
create table daily_spending (
  tenant_id text not null references tenants,
  day date not null,
  spent_usd numeric(14, 8) not null default 0,
  primary key (tenant_id, day)
);
select isolate_by_tenant('daily_spending', 'select, insert, update');
