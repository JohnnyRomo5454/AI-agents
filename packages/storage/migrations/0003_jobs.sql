create table jobs (
  tenant_id text not null references tenants,
  id text not null,
  type text not null,
  payload jsonb not null,
  conversation_id text,
  dedupe_key text,
  concurrency_key text,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'dead')),
  run_at timestamptz not null,
  attempt integer not null default 0,
  max_attempts integer not null check (max_attempts > 0),
  -- Grows with every claim. Only who holds the latest number can close the job.
  claim integer not null default 0,
  lease_until timestamptz,
  last_error text,
  created_at timestamptz not null,
  started_at timestamptz,
  finished_at timestamptz,
  seq bigint generated always as identity,
  primary key (tenant_id, id),
  foreign key (tenant_id, conversation_id) references conversations on delete cascade,
  check ((status = 'running') = (lease_until is not null))
);
select isolate_by_tenant('jobs', 'select, insert, update, delete');
create unique index jobs_dedupe on jobs (tenant_id, dedupe_key);
-- The claim already avoids it. This makes it impossible, whatever happens between two workers.
create unique index jobs_one_at_a_time on jobs (tenant_id, concurrency_key) where status = 'running';
create index jobs_in_line on jobs (tenant_id, concurrency_key, seq) where status in ('queued', 'running');
create index jobs_due on jobs (tenant_id, run_at, seq) where status = 'queued';
create index jobs_leases on jobs (tenant_id, lease_until) where status = 'running';
create index jobs_turn on jobs (tenant_id, started_at);
create index jobs_ended on jobs (tenant_id, status, finished_at, id) where status in ('done', 'dead');
create index jobs_conversation on jobs (tenant_id, conversation_id);

create policy worker_runs_all on jobs to ai_agents_worker using (true) with check (true);
grant select, update on jobs to ai_agents_worker;

-- Whether another job of the same line goes first. A job for later does not hold the line. One that waits for
-- another attempt does.
create function must_wait(p_tenant text, p_line text, p_seq bigint, p_now timestamptz) returns boolean
language sql stable as $$
  select p_line is not null and exists (
    select 1 from jobs j
    where j.tenant_id = p_tenant
      and j.concurrency_key = p_line
      and (
        j.status = 'running'
        or (j.status = 'queued' and j.seq < p_seq and (j.attempt > 0 or j.run_at <= p_now))
      )
  )
$$;

-- Puts back the jobs whose worker stopped answering. The ones without attempts left are dead, and only those are
-- returned: nobody else would ever report them.
create function recover_lost_jobs(p_now timestamptz) returns setof jobs
language sql as $$
  with recovered as (
    update jobs j
    set status = case when j.attempt < j.max_attempts then 'queued' else 'dead' end,
        finished_at = case when j.attempt < j.max_attempts then null else p_now end,
        lease_until = null,
        last_error = 'timeout: the worker stopped answering'
    from (
      select tenant_id, id from jobs
      where status = 'running' and lease_until <= p_now
      for update skip locked
    ) lost
    where j.tenant_id = lost.tenant_id and j.id = lost.id
    returning j.*
  )
  select * from recovered where status = 'dead'
$$;

-- Takes one job. The tenant that has waited longest since its last job goes first, so a client with ten thousand
-- documents does not leave the others without an answer.
create function claim_job(p_types text[], p_now timestamptz, p_lease_until timestamptz) returns setof jobs
language plpgsql as $$
declare
  v_tenant text;
  v_id text;
begin
  for v_tenant in
    select t.tenant_id
    from tenants t
    where exists (
      select 1 from jobs j
      where j.tenant_id = t.tenant_id and j.status = 'queued' and j.run_at <= p_now and j.type = any (p_types)
        and not must_wait(j.tenant_id, j.concurrency_key, j.seq, p_now)
    )
    order by (select max(j.started_at) from jobs j where j.tenant_id = t.tenant_id) nulls first, t.tenant_id
  loop
    select j.id into v_id
    from jobs j
    where j.tenant_id = v_tenant and j.status = 'queued' and j.run_at <= p_now and j.type = any (p_types)
      and not must_wait(j.tenant_id, j.concurrency_key, j.seq, p_now)
    order by j.run_at, j.seq
    limit 1
    for update skip locked;
    continue when not found;

    begin
      return query
        update jobs j
        set status = 'running', attempt = j.attempt + 1, claim = j.claim + 1, started_at = p_now, lease_until = p_lease_until
        where j.tenant_id = v_tenant and j.id = v_id
        returning j.*;
      return;
    exception when unique_violation then
      -- Another worker started a job of the same line at this very moment.
      continue;
    end;
  end loop;
end
$$;

revoke execute on function must_wait(text, text, bigint, timestamptz) from public;
revoke execute on function recover_lost_jobs(timestamptz) from public;
revoke execute on function claim_job(text[], timestamptz, timestamptz) from public;
grant execute on function must_wait(text, text, bigint, timestamptz) to ai_agents_worker;
grant execute on function recover_lost_jobs(timestamptz) to ai_agents_worker;
grant execute on function claim_job(text[], timestamptz, timestamptz) to ai_agents_worker;
