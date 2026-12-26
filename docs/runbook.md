# Runbook

What to watch, and what to do when an alert rings.

## Turning it on

Without more, nothing is measured or sent. With `OTEL_EXPORTER_OTLP_ENDPOINT` (an [OpenTelemetry](https://opentelemetry.io) collector), the server and the workers send numbers and traces with OTLP over HTTP. With Compose, everything comes ready:

```bash
# GRAFANA_PASSWORD in .env
docker compose -f compose.yaml -f compose.monitoring.yaml up -d --wait
```

A collector, Prometheus with [the alerts](../deploy/monitoring/alerts.yml) and Grafana with [a dashboard](../deploy/monitoring/dashboard.json) at `http://localhost:3001`, only from the server itself (from your computer: `ssh -L 3001:localhost:3001 your-server`). The alerts are shown in Prometheus; to receive them by mail or chat, add an [Alertmanager](https://prometheus.io/docs/alerting/latest/alertmanager/), which is not included.

No number and no span has a phone, an email or what somebody wrote.

| Number | What it is |
|---|---|
| `ai_agents_jobs_due`, `ai_agents_jobs_oldest_due_age_seconds` | Jobs that could run now, and how long the oldest has waited |
| `ai_agents_jobs_dead` | Jobs that failed for good and nobody tried again |
| `ai_agents_job_duration_seconds` | By `type` and `outcome` |
| `ai_agents_model_duration_seconds` | By `model_provider` and `outcome` |
| `ai_agents_http_duration_seconds` | By `route`, `method` and `status` |
| `ai_agents_budget_used_ratio` | Share of the daily budget spent today, by business |
| `ai_agents_conversations_unattended` | Customers who have waited more than 10 minutes for a person |

First, always: `docker compose ps` and `docker compose logs --since 15m server worker`. Every line of the log of a job has its `tenantId`, `conversationId` and `jobId`.

## DeadJobs

A message, a send, a notice of a call or a document was not done, after all its attempts. Nothing is lost: the job is kept with its reason for 30 days.

1. Which ones: `docker compose run --rm -e TENANT_ID=<business> server node apps/server/src/admin.ts dead-jobs`. The log has a line "Job failed for good" for each.
2. Fix the cause: the reason says whether it is the provider, a key or the database.
3. Try it again: `docker compose run --rm -e TENANT_ID=<business> -e JOB_ID=<id> server node apps/server/src/admin.ts retry-job`. Doing it twice is harmless: what was done outside is remembered.
4. A customer whose answer failed was already handed to a person: check the inbox of the panel.

A document that failed is tried again from its screen in the panel.

Of the [phone of a business](phone.md), the type says what it was: `phone.send` is a notice for its team, with the place in the key (often a Telegram chat that blocked the bot: `npm run phone -- notice <business>` tells); `phone.limit`, passing its calls to a person because the month reached its limit, so **its assistant goes on answering and spending**: look at it first; `phone.sheet` and `phone.crm`, where each call is kept.

## QueueBehind

The work waits for more than a minute.

1. Are the workers running and ready? `docker compose ps worker`. Start them: `docker compose up -d worker`.
2. Are the calls to the model slow (dashboard, "Time of a call to the model")? Then the workers are all waiting: add more, `docker compose up -d --scale worker=4`, or raise `WORKER_CONCURRENCY`.
3. Is the processor of the server full? See [load](load.md).
4. One business with a huge batch does not stop the others: workers take turns. The alert can still ring for that batch.

## NoWorker

No worker sends numbers: nobody is answering, or the collector is down.

1. `docker compose ps worker collector`, and their logs.
2. A worker that stops at start says why in its first lines: usually a variable missing or written wrong, or the database.

## ProviderDown

Most calls to the model fail. Customers are not left without an answer: the engine tries again, and then says that it has a problem and offers a person.

1. The status page of the provider, and the log of the worker (the error says `unauthorized`, `rate_limited` or `unavailable`).
2. `unauthorized`: the key expired or was changed. Put the new one in `.env` and `docker compose up -d --wait`.
3. `rate_limited` or `unavailable`: with `MODEL_PROVIDER=claude,openai` (and both keys) the second one answers while the first fails.
4. Afterwards, look at DeadJobs and at the conversations that wait for a person. Documents that failed meanwhile are tried again from the panel.

## SendingFails

Answers are written but do not leave by WhatsApp or Telegram. They are kept and tried again.

1. The log of the worker: "A message was not sent", with the business and the conversation.
2. An expired token of the channel is the usual cause: connect it again ([channels](channels.md)).
3. In the inbox of the panel, a message that may or may not have left is marked for a person to check. It is never sent twice by itself.

## SpendingUnusuallyFast

A business spent more than half of its daily budget in one hour.

1. The costs screen of its panel, and its conversations of that hour.
2. Somebody abusing the chat: the limits per visitor and address hold them; blocking an address is done in a firewall in front.
3. Nothing overspends: at the cap the assistant stops calling the model, and offers a person.

## BudgetNearlySpent

Today's budget of a business is almost gone. When it is, its assistant stops calling the model until tomorrow (UTC): it says that it could not finish and offers a person. If the traffic is real, raise the cap in the panel (Settings).

## ConversationsUnattended

Customers are waiting for a person. Tell the team of that business to open the inbox. The customer was already told that somebody is coming.
