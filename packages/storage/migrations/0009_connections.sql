-- Access that a business gave to its own systems. The tokens arrive already encrypted.
create table connections (
  tenant_id text not null references tenants on delete cascade,
  provider text not null,
  status text not null check (status in ('active', 'expired')),
  secrets text not null,
  account text,
  expires_at timestamptz not null,
  problem text,
  updated_at timestamptz not null,
  primary key (tenant_id, provider)
);
select isolate_by_tenant('connections', 'select, insert, update, delete');

-- A connection that was started and has not come back. The id is a hash of the state.
create table pending_connections (
  tenant_id text not null references tenants on delete cascade,
  id text not null,
  provider text not null,
  verifier text,
  expires_at timestamptz not null,
  primary key (tenant_id, id)
);
select isolate_by_tenant('pending_connections', 'select, insert, delete');

-- Who, among the processes, is doing something right now.
create table holds (
  tenant_id text not null references tenants on delete cascade,
  name text not null,
  holder text not null,
  until timestamptz not null,
  primary key (tenant_id, name)
);
select isolate_by_tenant('holds', 'select, insert, update, delete');

-- What was done on a system that cannot say it by itself.
create table done_keys (
  tenant_id text not null references tenants on delete cascade,
  key text not null,
  at timestamptz not null,
  primary key (tenant_id, key)
);
select isolate_by_tenant('done_keys', 'select, insert');
