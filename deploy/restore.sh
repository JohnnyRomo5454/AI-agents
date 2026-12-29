#!/bin/sh
# Puts a copy into an empty database: deploy/restore.sh backups/monday.dump
#
# With compose, the database must have just been created: docker compose up -d --wait db
# For a database somewhere else, set ADMIN_URL to it (empty, with the extension "vector" created) and OWNER to the
# user that the program connects with.
set -eu
file=${1:?which file}
owner=${OWNER:-ai_agents}
test -r "$file" || { echo "Cannot read $file" >&2; exit 1; }

# The roles belong to the whole server of Postgres, not to the database, so a copy does not bring them.
roles="
do \$\$
declare v_role text;
begin
  foreach v_role in array array['ai_agents_app', 'ai_agents_worker'] loop
    if not exists (select 1 from pg_roles where rolname = v_role) then
      execute format('create role %I nologin', v_role);
    end if;
    execute format('grant %I to %I %s', v_role, '$owner',
      case when current_setting('server_version_num')::int >= 160000 then 'with inherit false, set true' else '' end);
  end loop;
end
\$\$;"

# As the owner, so that everything is theirs as before. In one transaction: all of it or nothing.
restore="--role=$owner --no-owner --no-comments --exit-on-error --single-transaction"

# What was waiting to be written to somebody when the copy was made was probably written after it. It is kept apart,
# with the jobs that failed: nobody gets the same text twice, and each one can be looked at and sent.
hold="
do \$\$
declare v_count int;
begin
  update jobs set status = 'dead', lease_until = null, finished_at = now(),
         last_error = 'conflict: it was waiting in a copy that was restored, so it may have been sent already'
  where status in ('queued', 'running') and run_at <= now()
    and type in ('send', 'phone.notice', 'phone.send', 'phone.missed_call', 'phone.reminder', 'phone.review', 'phone.weekly');
  get diagnostics v_count = row_count;
  if v_count > 0 then
    raise warning '% messages were waiting in the copy and may have been sent already. They are held: look at them with dead-jobs, and send the ones that are missing with retry-job', v_count;
  end if;
end
\$\$;"

if [ -n "${ADMIN_URL:-}" ]; then
  psql -v ON_ERROR_STOP=1 --quiet --dbname "$ADMIN_URL" --command "$roles"
  # The tools here can be newer than the server. Version 17 and later begin with a setting that older servers do
  # not know, and stop there: the copy is written as SQL first, without that line. It has customer data, so only
  # its owner can read it, and it is deleted.
  script=$(mktemp)
  trap 'rm -f "$script"' EXIT
  pg_restore --role="$owner" --no-owner --no-comments --file="$script" "$file"
  if [ "$(psql --no-align --tuples-only --dbname "$ADMIN_URL" --command 'show server_version_num')" -lt 170000 ]; then
    # Only among the first lines, where the settings are: never in the data.
    sed '1,40{/^SET transaction_timeout = 0;$/d;}' "$script" | psql -v ON_ERROR_STOP=1 --quiet --single-transaction --dbname "$ADMIN_URL" --file - >/dev/null
  else
    psql -v ON_ERROR_STOP=1 --quiet --single-transaction --dbname "$ADMIN_URL" --file "$script" >/dev/null
  fi
  psql -v ON_ERROR_STOP=1 --quiet --dbname "$ADMIN_URL" --command "$hold"
else
  # The tools of the container have the version of the server.
  docker compose exec -T db psql -v ON_ERROR_STOP=1 --quiet -U postgres -d ai_agents --command "$roles"
  docker compose exec -T db pg_restore $restore -U postgres -d ai_agents <"$file"
  docker compose exec -T db psql -v ON_ERROR_STOP=1 --quiet -U postgres -d ai_agents --command "$hold"
fi
echo "Restored $file"
