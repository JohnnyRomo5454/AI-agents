# Load: what it holds, and where it stops first

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm run load --workspace @ai-agents/server
```

It starts the real server and the real workers as separate processes, creates 50 businesses with the documents of Bright Home, and 500 customers open the chat and write at the same time, two messages each. The model is the fake one, made as slow as a real one: 900 ms in the middle for each call, sometimes several times that. Each answer makes two calls: one to search, one to answer. [The programs](../apps/server/demo/load).

`BUSINESSES`, `CONVERSATIONS`, `ROUNDS`, `SERVERS`, `WORKERS`, `NOISY` and `LOAD_MODEL_MS` change the test.

## The numbers

Measured on one machine with **4 cores of an Intel Xeon at 2.10 GHz and 16 GB**, with Postgres 16, one server, two workers **and the program that plays the customers** all on it.

| | Message taken (p95) | Answer on screen (p50) | Answer on screen (p95) | Answers per second |
|---|---|---|---|---|
| Before: 5 messages at once per worker | 0.06 s | 90 s | 105 s | 4.8 |
| Now: 50 messages at once per worker | 1.7 s | 10 s | 16 s | 29 |

No message was lost or refused in any run. The times include the 1.5 seconds that the server waits in case the customer goes on writing, and the model itself.

These numbers say how the engine behaves with a slow model. They say nothing about a real provider: its speed and its limits of requests per minute are its own.

## One business with a lot of work

The same 500 conversations of one message, and at the same moment 500 more of a single business:

| | p95 of the answer |
|---|---|
| The other businesses, alone | 8 s |
| The other businesses, during the flood | 18 s |
| The business of the flood | 37 s |

Workers take turns between businesses, so the others finish long before the one that floods. They are still slower than on a quiet day: the machine is the same, and it has twice the work.

## What stops it first

1. **How many messages a worker answers at once** was the first limit: 5, while almost all the time is spent waiting for the model. It is now `WORKER_CONCURRENCY`, 50 by default.
2. **An answer that was written waited for the unanswered questions** of its business, because sending it was one more job in the same line. Sending has its own worker now. [Test](../apps/server/test/production.test.ts).
3. **Now it is the processor:** the four cores are at 100% during the run. About half of the transactions are the open chats asking the database for news, several times per second each.

## With more customers

- Add cores, or move Postgres to its own machine: the server and the workers share nothing in memory, so more processes need no changes.
- Count the connections: `DATABASE_POOL` (10) of each process, all together, must fit in the `max_connections` of Postgres.
- The next improvement in the code would be one query per business for the news of all its open chats, instead of one per chat. It is not done.
