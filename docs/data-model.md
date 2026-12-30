# Data model

Everything lives in one Postgres: data, jobs, traces and budgets. The code is in [`packages/storage`](../packages/storage), and the tables in its [migrations](../packages/storage/migrations). See it work with `npm run demo:storage`.

## Tables

```mermaid
erDiagram
  tenants ||--o{ agents : has
  agents ||--|{ agent_versions : "every version"
  agent_versions ||--o{ conversations : "answers with one version"
  conversations ||--o{ messages : "what people read"
  conversations ||--o{ history : "what the model reads"
  conversations ||--o{ actions : "what was done outside"
  conversations ||--o{ trace_steps : "how it was done"
  conversations |o--o{ jobs : "is about"
  conversations |o--o{ documents : "arrived in"
  tenants ||--o{ jobs : has
  tenants ||--o{ documents : has
  tenants ||--o{ knowledge_documents : "what agents know"
  knowledge_documents ||--|{ knowledge_versions : "the one that answers, and the next"
  knowledge_versions ||--o{ knowledge_chunks : "cut in"
  knowledge_chunks ||--o{ knowledge_vectors : "one per model"
  tenants ||--o{ costs : "what was spent"
  tenants ||--o{ daily_spending : "what is left today"

  tenants { text tenant_id PK "budget per day, days to keep" }
  agent_versions { jsonb blueprint "never changes" }
  conversations { text status "ai, waiting_human, human, closed" jsonb pending_approval "at most one" }
  messages { text external_id "unique per tenant and channel" }
  history { text key "one entry per run" }
  actions { text key "idempotency key" jsonb outcome "empty: in doubt" }
  knowledge_documents { int live_version "changes in one step" }
  knowledge_versions { text status "queued, processing, ready, failed" timestamptz valid_until "then it stops answering" }
  jobs { text concurrency_key "one at a time" text dedupe_key "same key, same job" int claim "who can close it" }
```

`tenant_id` is in every table, in every foreign key and first in every index. The diagram leaves it out.

`documents` are the files that a customer sends, such as an invoice. `knowledge_documents` are the ones of the business, that agents answer with: [Knowledge](knowledge.md). An agent can only use collections that have some document.

The server adds its own, all with `tenant_id` and the same isolation:

| Table | What it keeps |
|---|---|
| `deliveries` | Each piece of an answer on its way out, and whether it left |
| `conversation_events` | What the website shows live, so that who reconnects gets what was missed |
| `widget_keys`, `channel_connections` | Which agent answers each widget, number or bot. The keys of the providers are encrypted |
| `panel_users`, `panel_sessions`, `api_keys` | Who may come in. Passwords, sessions and keys are saved as hashes |
| `rate_counters` | How many requests of a hashed key in each minute |
| `unanswered_questions` | What a customer asked and the documents did not answer, grouped by topic, until somebody answers or dismisses it |

The [panel](../apps/panel/README.md) also needs who attends a conversation (`conversations.taken_by`) and from how much of the daily budget to warn (`tenants.alert_share`).

The [document reader](../agents/document-reader/README.md) has these:

| Table | What it keeps |
|---|---|
| `document_files`, `document_parts` | Each file as it arrived, once: one PDF, or the photos of one paper |
| `documents` | Each document found in a file: its type, fields with evidence, status, who decided, where it was sent, and what each step leaves for the next |
| `document_keys` | Which document owns an invoice number, so that the same one in another file is a duplicate |

Each step of the process is a job: it saves its result with the job of the next step, in one transaction.

`messages` has what a person reads in the inbox. `history` has the same talk as the model reads it, with the tool calls and their results.

## How each client is isolated

| Layer | What it does |
|---|---|
| Code | The only way to the data is `forTenant(tenantId, …)`, and every query names the tenant |
| Row-level security | Every transaction becomes `ai_agents_app`, a role without privileges that only sees the rows of `app.tenant_id`. Without a tenant, zero rows. It is forced, so it also applies to the owner of the tables |
| Transaction | The role and the tenant last until the end of the transaction. The next one to use that connection finds nothing |
| Foreign keys | They include the tenant: a row cannot point to a conversation of another client, although somebody knows its id |
| Jobs | The worker uses `ai_agents_worker`, a role that sees the jobs and the ids of the tenants, and nothing else. The code of each job runs inside its tenant, and asking for another one is an error |

[One test](../packages/storage/test/isolation.test.ts) tries every method with the ids of another tenant. Others read the catalog of Postgres, and fail if any table, now or in the future, forgets one of these rules.

A new table needs one line in its migration:

```sql
select isolate_by_tenant('my_table', 'select, insert, update, delete');
```

If it has a `conversation_id`, its foreign key needs `on delete cascade`, and its name goes in `OF_A_CONVERSATION`. The tests ask for both.

## Jobs

A job is saved in the same transaction as the data that causes it: both exist or neither does.

```mermaid
stateDiagram-v2
  [*] --> queued: enqueue
  queued --> running: claimed, with a lease
  running --> done: it ended well
  running --> queued: failed, waits longer each time
  running --> queued: the lease ended
  running --> dead: no attempts left, or an error that will not change
  dead --> queued: a person tries it again
```

- **At least once.** A process can die between doing the work and saying so, and then the job runs again. What a job does must be safe to repeat.
- **In order.** Jobs with the same `concurrencyKey` run one at a time and in the order in which they were added. One that waits for another attempt holds its line; one scheduled for later does not. If two transactions that overlap add to the same line, the order is the one in which they are saved.
- **Leases.** A worker renews its lease while it works. If it stops, another worker takes the job when the lease ends, and from then on the first one cannot close it.
- **Turns.** The tenant that has waited longest goes first, so a client with thousands of documents does not leave the others waiting.
- **Dead jobs** stay visible with their error, and send an alert.

Leases compare the clocks of the servers: they must be synchronized, as any server is by default.

## Calls

`calls` has the numbers, the transcript, how it ended and the record. `call_requests` has each request of the voice model with its result, so the same one gets the same answer. Each call has a conversation, and is deleted with it. A person is also found by the phone they called from or gave. [Voice](voice.md).

What the [phone of a business](phone.md) needs besides:

| Table | What it has |
|---|---|
| `customer_texts` | The texts that left for a customer, with the key that makes each of them leave once. Of the phone, only a hash. Deleted with the call |
| `visit_texts` | The visits whose customer said yes to texts, and the call in which they said it. Without a row here nobody is written to about a visit. Deleted with the call |
| `text_opt_outs` | Who asked for no more texts, as a hash. It is kept when everything else about them is deleted: otherwise they would be written to again |
| `erased_usage` | The minutes of the calls that were erased, added up by hour and without anything of who called: the month of the business goes on counting them. Deleted after 62 days |
| `phone_lines` | Where the calls of a business go when its month reached the limit, and what its team was told of it |

## Money

`daily_spending` is the limit: the engine reserves the estimate of each call before making it, in one statement that locks the row of the day, so simultaneous runs cannot pass the budget together. A process that dies before settling leaves its estimate counted: the tenant can spend a little less that day, never more.

`costs` is the record for reports. It is written apart, and it has nothing about any person.

## Deleting data

- `privacy.eraseCustomer` deletes the conversations of a person in a channel, and everything that belongs to them. What arrives later for those conversations finds nothing to attach to, and fails.
- The unanswered questions of a conversation are deleted with it, also when a person asks to be erased.
- `cleanUp`, which the worker runs every 6 hours, deletes the conversations and documents older than the days of each tenant, and the jobs and the marks of what was already done that are more than 30 days old. After that, the `dedupeKey` of a deleted job can be used again.
- A job or a document without `conversationId` cannot be linked to a person. Whoever creates it must fill it in when there is one.
- The documents of the business are not of any person: they stay until `knowledge.remove`, which deletes them with their fragments and vectors. Do not upload there data of customers.
- Copies of the database keep what was deleted until they expire.

## Migrations

Numbered SQL files, applied in order and in one transaction: if one fails, nothing changes. Several processes can start at once. There is no way back: a mistake is corrected with a new file, and a file that was already applied cannot change.

They need a user who owns the database and can create roles. The extension [pgvector](https://github.com/pgvector/pgvector) must be installed in the server, and only an administrator can activate it: if that user is not one, run `create extension vector` as the administrator before the migrations. Nothing else needs an administrator. Use Postgres 16 or newer: before it, that user would also see the jobs of every tenant when it connects by hand, because older versions cannot separate being a member of a role from having its permissions.

## Running it

```ts
const db = await openPostgres({ url, logger });   // or openPglite(), with nothing to install
await migrate(db);
const storage = new PostgresStorage({ db, clock, ids, logger, catalog: { tools } });
```

The tests use PGlite. With `DATABASE_URL`, the same ones run on a real server, together with the ones that need several connections, such as killing a process in the middle of a job. Each test file creates its own database there and deletes it at the end.

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
```

The automatic checks of this repository run both.
