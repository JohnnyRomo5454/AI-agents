#!/bin/sh
# One file with everything: deploy/backup.sh backups/monday.dump
#
# With compose it needs nothing else. For a database somewhere else, set ADMIN_URL to a user that skips row-level
# security (a superuser, or one with BYPASSRLS): any other one would leave rows out, and pg_dump refuses.
set -eu
file=${1:?which file}
mkdir -p "$(dirname "$file")"
# Only the owner may read it: it has everything the customers wrote.
umask 077
# A copy that fails leaves nothing: half a copy is of no use, and fills the disk.
trap 'rm -f "$file.part"' EXIT
if [ -n "${ADMIN_URL:-}" ]; then
  pg_dump --format=custom --dbname "$ADMIN_URL" >"$file.part"
else
  docker compose exec -T db pg_dump --format=custom -U postgres ai_agents >"$file.part"
fi
# A half copy never takes the name of a whole one.
mv "$file.part" "$file"
echo "Saved $file"
