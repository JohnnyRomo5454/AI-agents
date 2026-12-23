-- Two roles without login and without privileges of their own. Every transaction of the program becomes one of them:
--   ai_agents_app     reads and writes the rows of one tenant
--   ai_agents_worker  claims and closes jobs of every tenant, and sees nothing else
-- Roles belong to the whole server, so another database of the same server may have created them already.
do $$
declare
  v_role text;
begin
  foreach v_role in array array['ai_agents_app', 'ai_agents_worker'] loop
    begin
      execute format('create role %I nologin', v_role);
    exception when duplicate_object or unique_violation then
      null;
    end;
    if exists (select 1 from pg_roles where rolname = v_role and (rolsuper or rolbypassrls)) then
      raise exception 'The role % must not be able to skip row-level security', v_role;
    end if;
    -- A superuser can become any role. Anybody else needs to be a member, and only to become it when asked: with
    -- `inherit`, the owner of the tables would see through the policies of the worker all the time.
    if not (select rolsuper from pg_roles where rolname = current_user) then
      begin
        execute format(
          'grant %I to current_user %s',
          v_role,
          case when current_setting('server_version_num')::int >= 160000 then 'with inherit false, set true' else '' end
        );
      exception when insufficient_privilege then
        null; -- An administrator created the role, and must have granted it.
      end;
    end if;
  end loop;
end
$$;

grant usage on schema public to ai_agents_app, ai_agents_worker;

-- Every table with data calls this function. `force` applies the policy to the owner of the table too,
-- and without `app.tenant_id` the comparison is never true: no tenant, no rows.
create function isolate_by_tenant(p_table regclass, p_privileges text) returns void
language plpgsql as $$
begin
  execute format('alter table %s enable row level security', p_table);
  execute format('alter table %s force row level security', p_table);
  execute format(
    'create policy tenant_isolation on %s to ai_agents_app
       using (tenant_id = current_setting(''app.tenant_id'', true))
       with check (tenant_id = current_setting(''app.tenant_id'', true))',
    p_table
  );
  execute format('grant %s on %s to ai_agents_app', p_privileges, p_table);
end
$$;
revoke execute on function isolate_by_tenant(regclass, text) from public;

create table tenants (
  tenant_id text primary key check (tenant_id <> ''),
  name text not null,
  daily_budget_usd numeric(12, 6) not null check (daily_budget_usd >= 0),
  -- null keeps everything.
  retention_days integer check (retention_days > 0),
  created_at timestamptz not null
);
select isolate_by_tenant('tenants', 'select, insert, update');

-- The worker goes through the tenants, and only knows their ids.
create policy worker_reads_ids on tenants for select to ai_agents_worker using (true);
grant select (tenant_id) on tenants to ai_agents_worker;
