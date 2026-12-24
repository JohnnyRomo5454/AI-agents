#!/bin/sh
# Installs from nothing with compose, uses it, copies it, destroys the database, restores it and uses it again.
# The image must be built already. It deletes the database of the compose project it runs in: not for a real one.
set -eu
cd "$(dirname "$0")/.."

export COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-ai-agents-smoke}
export POSTGRES_PASSWORD=invented-admin-password DATABASE_PASSWORD=invented-program-password
export SERVER_SECRET=an-invented-secret-only-for-the-smoke-test
export HTTP_PORT=${HTTP_PORT:-18080} HTTPS_PORT=${HTTPS_PORT:-18443}
work=$(mktemp -d)
cleanUp() {
  status=$?
  [ "$status" -eq 0 ] || docker compose logs --tail 50 >&2 || true
  docker compose down --volumes --timeout 45 >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanUp EXIT

up() { docker compose up --detach --wait --wait-timeout 180 --no-build "$@"; }

docker compose down --volumes >/dev/null 2>&1
up
docker compose run --rm --no-deps \
  -e BUSINESS_ID=juniper-dental -e BUSINESS_NAME="Juniper Dental" \
  -e BUSINESS_ABOUT="A dental clinic on Alder Street that opens from Monday to Friday." \
  -e OWNER_EMAIL=owner@juniper-dental.test -e SITE_URL=https://juniper-dental.test \
  server node apps/server/src/admin.ts create-business >"$work/created"
node -e 'const fs = require("fs"); const text = fs.readFileSync(process.argv[1], "utf8"); fs.writeFileSync(process.argv[2], JSON.stringify({ widgetKey: /Widget key: (\S+)/.exec(text)[1], password: /shown only now: (\S+)/.exec(text)[1] }))' "$work/created" "$work/keys.json"
node deploy/smoke.ts "http://localhost:$HTTP_PORT" "$work/keys.json"

deploy/backup.sh "$work/copy.dump"
docker compose down --volumes --timeout 45
up db
deploy/restore.sh "$work/copy.dump"
up
node deploy/smoke.ts "http://localhost:$HTTP_PORT" "$work/keys.json"

# Stopping must not cut anything: each process ends what it is doing and leaves with 0.
docker compose stop --timeout 45 server worker
for service in server worker; do
  code=$(docker inspect --format '{{.State.ExitCode}}' "$(docker compose ps --all --quiet "$service")")
  [ "$code" -eq 0 ] || { echo "FAILED: $service left with $code" >&2; exit 1; }
done
echo "OK: installed, used, restored and stopped"
