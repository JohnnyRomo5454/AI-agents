-- What the erased calls used. Erasing what a customer said does not give back the minutes that the business already
-- spent: without this, its month would start again and its limit would open. Nobody can be told from it: only an hour and sums.
create table erased_usage (
  tenant_id text not null references tenants,
  hour timestamptz not null,
  calls integer not null,
  seconds double precision not null,
  cost_usd double precision not null,
  priced_seconds double precision not null,
  primary key (tenant_id, hour)
);
select isolate_by_tenant('erased_usage', 'select, insert, update, delete');
