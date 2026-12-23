-- What the server needs: who may come in, where messages arrive and leave, and what happened live.

-- A customer message has the run that answers it once one takes it. `sent_at` is when the person wrote it.
alter table messages add column sent_at timestamptz, add column attachment text;
grant update (run_id, sent_at, attachment) on messages to ai_agents_app;
create index messages_unclaimed on messages (tenant_id, conversation_id, seq) where author = 'customer' and run_id is null;

-- Since when a conversation waits for a person, and by which number or bot it came.
alter table conversations add column handoff_at timestamptz, add column connection_id text;

-- One piece of an answer on its way out. `id` is also the idempotency key that the channel receives.
create table deliveries (
  tenant_id text not null,
  id text not null,
  conversation_id text not null,
  message_id text not null,
  part integer not null,
  text text not null,
  options jsonb not null,
  -- sending: it was about to leave. unknown: nobody knows whether it did. held: a person must deal with it.
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'held', 'unknown', 'cancelled')),
  external_id text,
  reason text,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (tenant_id, id),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade
);
select isolate_by_tenant('deliveries', 'select, insert, update, delete');
create index deliveries_message on deliveries (tenant_id, conversation_id, message_id, part);

-- What a visitor of the web receives live, so that whoever reconnects gets what they missed.
create table conversation_events (
  tenant_id text not null,
  conversation_id text not null,
  type text not null,
  data jsonb not null,
  run_id text,
  -- Same key, same event.
  key text,
  created_at timestamptz not null,
  seq bigint generated always as identity,
  primary key (tenant_id, seq),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade
);
select isolate_by_tenant('conversation_events', 'select, insert, delete');
create index conversation_events_order on conversation_events (tenant_id, conversation_id, seq);
create unique index conversation_events_key on conversation_events (tenant_id, key);

-- The public side of a widget: which agent, and on which sites.
create table widget_keys (
  tenant_id text not null references tenants,
  id text not null,
  agent_id text not null,
  allowed_origins jsonb not null,
  created_at timestamptz not null,
  primary key (tenant_id, id),
  foreign key (tenant_id, agent_id) references agents
);
select isolate_by_tenant('widget_keys', 'select, insert, update, delete');

-- A number of WhatsApp or a bot of Telegram. `secrets` is encrypted by the server: the database never reads it.
create table channel_connections (
  tenant_id text not null references tenants,
  id text not null,
  channel text not null check (channel in ('whatsapp', 'telegram')),
  agent_id text not null,
  config jsonb not null,
  secrets text not null,
  created_at timestamptz not null,
  primary key (tenant_id, id),
  foreign key (tenant_id, agent_id) references agents
);
select isolate_by_tenant('channel_connections', 'select, insert, update, delete');

create table panel_users (
  tenant_id text not null references tenants,
  id text not null,
  email text not null,
  name text not null,
  role text not null check (role in ('owner', 'agent', 'viewer')),
  password_hash text not null,
  created_at timestamptz not null,
  primary key (tenant_id, id),
  unique (tenant_id, email)
);
select isolate_by_tenant('panel_users', 'select, insert, update, delete');

create table panel_sessions (
  tenant_id text not null,
  token_hash text not null,
  user_id text not null,
  csrf_token text not null,
  expires_at timestamptz not null,
  primary key (tenant_id, token_hash),
  foreign key (tenant_id, user_id) references panel_users on delete cascade
);
select isolate_by_tenant('panel_sessions', 'select, insert, delete');

create table api_keys (
  tenant_id text not null references tenants,
  id text not null,
  name text not null,
  key_hash text not null,
  scopes jsonb not null,
  created_at timestamptz not null,
  revoked_at timestamptz,
  primary key (tenant_id, id)
);
select isolate_by_tenant('api_keys', 'select, insert, update');

-- How many times something happened in a window of time, for the limits that hold with several servers. The key is
-- a hash: no address is stored. What is counted before knowing who asks goes under the tenant "platform".
create table rate_counters (
  tenant_id text not null,
  key text not null,
  window_start timestamptz not null,
  hits integer not null,
  primary key (tenant_id, key, window_start)
);
select isolate_by_tenant('rate_counters', 'select, insert, update, delete');
