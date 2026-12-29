# Installing it

Two ways: everything on [one server of your own](#on-a-server-of-your-own) with Docker Compose, or [the image on a managed service](#on-a-managed-service) with a Postgres of the provider.

What runs:

| | What it does | How many |
|---|---|---|
| `server` | The API, the widget and the panel | One or more |
| `worker` | Answers messages, reads documents, sends, and deletes old data | One or more |
| `migrate` | Brings the database up to date, and ends | Before each new version |
| `db` | Postgres 16 or newer with [pgvector](https://github.com/pgvector/pgvector): all the data is there | One |
| `proxy` | [Caddy](https://caddyserver.com): HTTPS, with its certificate | One |

`server`, `worker` and `migrate` are one image. The panel is inside it: the server gives it from the same address as the API.

## On a server of your own

You need Linux with [Docker Engine and Compose](https://docs.docker.com/engine/install/), and a domain that points to it, with ports 80 and 443 open.

**1. The secrets.** In a file `.env` next to `compose.yaml`, that only you can read (`chmod 600 .env`):

```bash
# Three different ones, for example each from: openssl rand -hex 32
POSTGRES_PASSWORD=
DATABASE_PASSWORD=
SERVER_SECRET=
# Your domain. Caddy asks for its certificate by itself.
SITE_ADDRESS=agents.your-business.test
HTTP_PORT=80
HTTPS_PORT=443
```

`SERVER_SECRET` must never change: it signs the visits and seals the keys of WhatsApp, Telegram and the connected accounts. With another one, those have to be connected again. Keep a copy of `.env` somewhere safe and apart from the server.

`DATABASE_PASSWORD` goes inside the address of the database: letters and digits only, as `openssl rand -hex` gives.

**2. Start it.**

```bash
docker compose build
docker compose up -d --wait
```

**3. The first business** and its owner:

```bash
docker compose run --rm \
  -e BUSINESS_ID=juniper-dental -e BUSINESS_NAME="Juniper Dental" \
  -e BUSINESS_ABOUT="A dental clinic on Alder Street that opens from Monday to Friday." \
  -e OWNER_NAME="Ana Ruiz" -e OWNER_EMAIL=owner@juniper-dental.test -e SITE_URL=https://juniper-dental.test \
  server node apps/server/src/admin.ts create-business
```

It prints the password of the owner, only that time, and the key of the widget.

**4. Use it.** The panel is at `https://your-domain/panel/`, where the business uploads its documents. The chat goes on its website with one line:

```html
<script src="https://your-domain/widget.js" data-key="wk...." defer></script>
```

WhatsApp and Telegram are connected with `docker compose run --rm -e CHANNEL=... server node apps/server/src/connect.ts` ([channels](channels.md)).

To try it on your own computer, leave out `SITE_ADDRESS`, `HTTP_PORT` and `HTTPS_PORT`: it is at `http://localhost:8080`. Without HTTPS the panel only works on `localhost`, because its cookie asks for it.

### What is not connected on the first day

The assistant of a new business answers from its documents and passes everything else to a person, who sees it waiting in the panel. It does not take requests or look up orders: nothing would receive them ([test](../apps/server/test/production.test.ts)).

- **A CRM, orders or a calendar** are connected in code: the tools of the business in [`start`](../apps/server/src/start.ts), as [the invented company](../apps/server/src/demo/bright-home.ts) does, and their names in its assistant. The adapters are in [Connections](connectors.md).
- **The search** uses the fake embeddings, which find the same words and a few synonyms, not the meaning. For real ones, see [Providers](providers.md#embeddings).
- **The alerts** go to the log of the server. To get by Telegram what failed for good, put `OPERATOR_TELEGRAM_BOT_TOKEN` and `OPERATOR_TELEGRAM_CHAT_ID` in `.env`.
- **The phone** is a folder for each business: [step by step](phone-setup.md).

### The model

Without more, it answers with the fake model, which costs nothing and repeats what the documents say. For a real one, add to `.env`:

```bash
MODEL_PROVIDER=claude
ANTHROPIC_API_KEY=
```

Then `docker compose up -d --wait`. The other names and variables are in [.env.example](../.env.example).

A variable with its name written wrong stops the program, which says which one you meant. So does a missing one that is needed: `docker compose logs server`.

### A forgotten password

An owner gives a new one to anybody of the team, in Settings → Team. For an owner, whoever has the server:

```bash
docker compose run --rm -e TENANT_ID=juniper-dental -e EMAIL=owner@juniper-dental.test \
  server node apps/server/src/admin.ts new-password
```

It prints the new one, only that time, and ends the sessions that were open with the old one. Everybody can then choose their own in the panel, with **Change password**.

## Copies

```bash
deploy/backup.sh backups/$(date +%F).dump
```

The folder `businesses` is not in the database: copy it too, and as privately, because it has keys.

It can run while everything works. Do it every day (with cron, for example), and **send the copies somewhere else**: one on the same disk is lost with it. They have everything the customers wrote, also what was deleted later, so keep them private and delete them after the time you promise.

### Restoring

It needs a database that was just created, empty.

```bash
docker compose down
# This deletes the database of this server. Be sure that the copy is the one you want.
docker volume rm "$(basename "$PWD")_db"
docker compose up -d --wait db
deploy/restore.sh backups/2026-03-01.dump
docker compose up -d --wait
```

**Messages that were waiting in the copy are held.** They were probably sent after it was made, and nobody should get them twice. When there are some, the script says how many: look at them with [`dead-jobs`](runbook.md#deadjobs) and send the ones that are missing with `retry-job`. What happened after the copy is not in it: for the [phones](phone.md), look at the calls of those days in Retell, and at who asked for no more texts.

The volume is named after the folder; `docker volume ls` shows it. Try the restore from time to time on another machine: a copy that was never restored may not work. The automatic checks of this repository do it on every change ([deploy/smoke.sh](../deploy/smoke.sh): install, use, copy, destroy, restore and use again), and also [a test](../apps/server/test/restore.postgres.test.ts).

## New versions

```bash
deploy/backup.sh backups/before-update.dump
git pull
VERSION=$(git rev-parse --short HEAD) docker compose build
VERSION=$(git rev-parse --short HEAD) docker compose up -d --wait
```

`migrate` runs first and the others start when it ends. A change of the database waits at most 3 seconds for a table that is in use, lets the traffic pass and tries again ([test](../packages/storage/test/migrate-traffic.postgres.test.ts)).

While the containers are replaced the server does not answer for a moment. The widget keeps what the customer wrote and sends it when it can; WhatsApp and Telegram deliver again. A worker that is told to stop ends what it is doing first.

### Going back

Each version keeps its image. Name the one before:

```bash
VERSION=<the previous one> docker compose up -d --wait --no-build server worker proxy
```

The database stays as the new version left it, and the old program works with it: changes only add things. A change that removes or renames something must wait until no running version uses it. If the data itself was damaged, restore the copy made before the update: what happened after it is lost.

## On a managed service

Any service that runs containers, with a managed Postgres, can do it. What it needs:

- **Database:** Postgres 16 or newer with the extension `vector`. The user of the program owns its database and can create roles, and is **not** a superuser. If it cannot create the extension, an administrator runs `create extension vector` once ([data model](data-model.md#migrations)). A pooler in transaction mode works.
- **Image:** built from the `Dockerfile` of this repository.
- **Before each version:** `node apps/server/src/admin.ts migrate`, as a one-off task. The server and the worker also do it when they start, so nothing breaks if it is skipped.
- **Server:** the command of the image, with `ROLE=server` and `PORT` as the service says. Health check: `/ready`.
- **Worker:** the same, with `ROLE=worker`. It has no public address; its health check is `/ready` on `HEALTH_PORT` (3000 in the image).
- **Secrets:** `DATABASE_URL` (with `?sslmode=require` if the database asks for it) and `SERVER_SECRET`, in the secret manager of the service, not in the image.
- **HTTPS:** the one of the service. Set `TRUST_PROXY=true` only if its proxy adds the address of the visitor at the **end** of `x-forwarded-for`; with another one, anybody could invent an address and pass the limits.
- **Copies:** the snapshots of the provider, and try to restore one. `deploy/backup.sh` with `ADMIN_URL` also works, with a user that skips row-level security; not every provider gives one.
- **Stopping:** give the worker 45 seconds.

These steps are not tried against any particular provider: the names of their settings are theirs.

## When something goes wrong

What to watch and what to do with each alert: [the runbook](runbook.md). How much one server holds: [load](load.md).
