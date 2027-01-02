# Channels and the server

A channel is how a customer writes: the website, WhatsApp or Telegram. Its adapter is in [`packages/channels`](../packages/channels), and [`apps/server`](../apps/server) receives, answers and sends. `npm run demo:channels` shows one person using the three, with fake providers.

## What happens to a message

| Step | What the code does |
|---|---|
| Arrives | Checks the signature over the exact bytes, saves it and queues a job, in one transaction. The same delivery again changes nothing |
| Waits | 1.5 seconds of quiet, so that who writes in pieces gets one answer. After 15 seconds it is answered anyway |
| Is answered | The worker takes the messages of the conversation together. A voice message or a picture is [read first](#voice-messages-and-pictures). What nobody can read (a place, a video) gets a kind answer, and the model is not called |
| Leaves | The answer is saved first and sent by another job. A send that fails is tried again without calling the model again |

**A message that arrives while the agent is answering.** The answer is started again, with both, only while nothing was done and nothing was shown. After a tool that changes something, a question of approval, a handoff or a sentence that the visitor of the website already read, the answer is finished, and the new message gets its own.

**When a send fails.** If it surely did not arrive (no connection, too many requests), it is tried again. If nobody knows whether it arrived (a timeout, or the server stopped in the middle), it is **not** repeated: WhatsApp and Telegram have no key to recognize a repeated send. The team gets an alert to check it.

**WhatsApp after 24 hours.** Free text is not allowed, so the message stays for a person and the team gets an alert. An answer is never turned into a template by itself.

**When the channel was disconnected.** The answer is kept, marked as not sent, and the team is told.

**One conversation per person and channel.** Somebody who writes to two WhatsApp numbers of the same business goes on with the conversation that was open, and with its agent.

**When the answer itself fails.** If something of ours breaks, it is tried 3 times. After the last one a person is called and the customer is told, so nobody waits for an answer that will not come.

**A confirmation and something else.** "Yes" followed at once by another message does what was confirmed, and the other message gets its own answer. When a person takes the conversation, what the agent was waiting to confirm is dropped: a later "yes" answers the person.

## Voice messages and pictures

Only of WhatsApp, so far. They are read before the turn starts, and from there on they are words: the history, the confirmations and the panel know nothing of audio.

| | Voice messages | Pictures |
|---|---|---|
| Who reads them | [whisper.cpp](https://github.com/ggml-org/whisper.cpp), in the same machine: the voice goes to nobody else | The model that answers, in its fast version |
| How it is turned on | `COMPOSE_PROFILES=ears` and `TRANSCRIBER_URL=http://ears:8080/inference` | By itself, with a real model |
| What it costs | Nothing. About 7 seconds of one processor for each one, and 200 MB of memory | A fraction of a cent, inside the daily budget of the business |
| Limits | 2 MB, more than ten minutes | 3.7 MB; JPEG, PNG or WebP |

- **The file is never stored**, only its words. What the customer sent stays marked as it was.
- **When it cannot be read** (silence, noise, a service that is down), the customer is asked once to write it. The conversation goes on.
- **A spoken "yes" confirms**, as a written one, and only the question that had already arrived.
- **A name or a phone can be heard wrong.** The agent reads them back, and a visit always shows its details before it is booked.
- **While a person attends**, a voice message is written down for them. A picture is not.

## Calls by WhatsApp

A customer can call the same number that they write to, and the assistant of [the phone of the business](phone.md) answers. WhatsApp gives the offer of a connection and Retell answers offers, so this server only introduces them: [the audio goes straight between them](../apps/server/src/phone/whatsapp-call.ts), without another company in the middle and without a phone number.

- **It is one more call:** the same tools, limits, notices and record. Who calls is the number of their WhatsApp.
- **It cannot be passed to a phone.** Who asks for a person leaves a message, and the team calls.
- **When it cannot be answered** (the month is used up, Retell is down), it is rejected at once and the customer reads that they can write.

To turn it on: create the assistant with `npm run phone -- create`, start the server again, subscribe the webhook of Meta to `calls`, and give the number permission with a token that works:

```bash
TENANT_ID=my-business WHATSAPP_CALLS=on node apps/server/src/renew.ts < token.txt
```

Meta only lets [numbers that can write to 2,000 people a day](https://developers.facebook.com/documentation/business-messaging/whatsapp/calling) take calls. Its test numbers can without that.

> The side of Retell was tried for real on 2027-01-02, with a browser in the place of WhatsApp: connected in half a second, and the greeting was heard. The side of WhatsApp was tested with invented deliveries only: **no customer has called yet**.

## Messages that start here

A channel answers who wrote first. A [`Messenger`](../packages/contracts/src/messenger.ts) starts: a notice for the team, or a text that a customer agreed to. There is one for Telegram, email (Resend), WhatsApp with an approved template, and SMS (Twilio), and all pass [one contract](../packages/channels/src/testing/messenger-contract.ts). They say apart what surely did not leave, which can be tried again, from what nobody knows. Who uses them: [the phone of a business](phone.md).

## The website (widget)

[The widget](../apps/widget/README.md) is one line in a page, and the server gives it at `/widget.js`. This is how it talks to the server, for whoever wants another one. The [API description](../apps/server/src/http/routes.ts) is served at `/v1/openapi.json`.

| Step | Request |
|---|---|
| Open a visit | `POST /v1/widget/session` with the key of the widget. Only from the sites in its list |
| Send | `POST /v1/widget/messages` with the token, an `id` of your own and the `text` |
| Receive | `GET /v1/widget/events` (Server-Sent Events). With `Last-Event-ID`, it receives what it missed. The token goes in `Authorization`; `EventSource` cannot send it, and has `?token=` |
| Reload | `GET /v1/widget/conversation`. Its `cursor` goes as `Last-Event-ID` in the next request of events, so nothing is lost and nothing comes twice |

| Event | What to do with it |
|---|---|
| `message` | A whole message of anybody, also what the visitor wrote in another tab, with the `clientId` that the widget gave it. It replaces the live text of its `runId`. `options` are its buttons |
| `delta` | The next piece of the answer `runId` |
| `restart` | Forget the live text of `runId`: it is written again from the beginning |
| `status` | `ai`, `waiting_human`, `human` or `closed`. With a person, the live text is forgotten |

The token lasts 7 days. A new session with the old token goes on with the same conversation.

## People of the business

They do it in the [panel](../apps/panel/README.md), or through the API with a session of it (`POST /v1/panel/login`, cookie and `x-csrf-token`) or an API key (`Authorization: Bearer`):

| Request | What it does |
|---|---|
| `GET /v1/conversations` | The inbox, also with `?status=waiting_human` |
| `POST /v1/conversations/:id/take` | From now on the agent is silent, also with an answer that was on its way. If another person is attending, it is refused unless the request says `force` |
| `POST /v1/conversations/:id/reply` | A person answers. The header `Idempotency-Key` prevents sending it twice |
| `POST /v1/conversations/:id/release` | Back to the agent |
| `POST /v1/conversations/:id/close` | Ends it |
| `POST /v1/conversations/:id/approvals/:approvalId` | Approves or rejects what needs the team |

If nobody takes a conversation that waits, after 10 minutes the team is alerted again and the customer is told that nobody is free yet.

| Role | Can |
|---|---|
| `viewer` | Read |
| `agent` | Read, attend and approve |
| `owner` | Also create and revoke API keys |

## Connect a real WhatsApp number

> The adapter is tested with invented deliveries. It was **not** tried with a real account. Check each step against [the documentation](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint). The only model so far is the mock one.

1. In [Meta for Developers](https://developers.facebook.com), create an app with the WhatsApp product.
2. Get the **phone number ID**, the **app secret** and a **permanent access token**.
3. Choose a **verify token**: any long random word.
4. Save them, encrypted, for a business and an agent that exist in your database:

```bash
export DATABASE_URL=... SERVER_SECRET=...   # the same ones of the server
export CHANNEL=whatsapp TENANT_ID=your-business AGENT_ID=support
export WHATSAPP_PHONE_NUMBER_ID=... WHATSAPP_APP_SECRET=... WHATSAPP_VERIFY_TOKEN=... WHATSAPP_ACCESS_TOKEN=...
node apps/server/src/connect.ts
```

5. It prints the address of the webhook. Write it in Meta, with the verify token, and subscribe to `messages`.

## Book visits by WhatsApp

A business with a [phone folder](phone.md) also has a written assistant, with the same calendar and services. Connect the number with `TENANT_ID` set to the name of its folder and `AGENT_ID=chat`, once the server started with that folder. It books, moves and cancels after the customer says yes, takes messages, and tells the team where it reads its calls.

It needs a real model (`MODEL_PROVIDER` and its key): the mock one does not understand a customer. It does not send reminders of the visits that it books.

## Connect a real Telegram bot

> Not tried with a real bot. See the [Bot API](https://core.telegram.org/bots/api#setwebhook).

1. Ask [@BotFather](https://t.me/BotFather) for a bot, and keep its token.
2. Choose a secret token: 8 to 256 letters, numbers, `_` or `-`.
3. Save both:

```bash
export DATABASE_URL=... SERVER_SECRET=...
export CHANNEL=telegram TENANT_ID=your-business AGENT_ID=support
export TELEGRAM_BOT_TOKEN=... TELEGRAM_SECRET_TOKEN=...
node apps/server/src/connect.ts
```

4. Tell Telegram where to deliver, with the address that was printed:

```bash
curl "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  --data-urlencode "url=https://YOUR-DOMAIN/v1/webhooks/telegram/..." \
  --data-urlencode "secret_token=$TELEGRAM_SECRET_TOKEN"
```

Only private chats are answered.

## Run it

| Variable | For |
|---|---|
| `DATABASE_URL` | Postgres. Without it, the demo runs in memory |
| `SERVER_SECRET` | Signs the visitor tokens and encrypts the keys of the channels. At least 32 characters. Needed with a database, and it must not change |
| `ROLE` | `all` (default), `server` or `worker`, to run them apart |
| `PORT` | Default 3000 |
| `TRUST_PROXY` | `true` behind a proxy that writes `x-forwarded-for`. Without it, the limit by address counts the proxy |
| `SECURE_COOKIES` | Default `true` with a database |
| `WIDGET_FILE` | Default `apps/widget/dist/widget.js`, where `npm run build:widget` leaves it. Without the file, `/widget.js` is a 404 |
| `PANEL_DIR` | Default `apps/panel/dist`, where `npm run build:panel` leaves it. Without it, there is no `/panel/` |

`GET /health` says that the process is alive, and `GET /ready` that the database answers and is up to date. On `SIGINT` or `SIGTERM`, it stops taking requests, finishes the running jobs and closes.

There is no screen yet to create a business, its agent and its users in a real database: it is done with code, as [the demo does](../apps/server/src/demo/seed.ts).

## Add a channel

1. Write the adapter in `packages/channels/src`: the [`Channel`](../packages/contracts/src/channel.ts) port. `verify` runs before `parse`, and `externalId` is the same for the same delivery.
2. Write its fake provider in [`testing`](../packages/channels/src/testing/fakes.ts) and add it to [the contract tests](../packages/channels/test/contract.test.ts): signature, repeats, long texts, batches and receipts.
3. In the server: build it in [`connectionChannel`](../apps/server/src/runtime.ts), add its webhook in [`webhooks.ts`](../apps/server/src/http/webhooks.ts) and its keys in [`connect-channel.ts`](../apps/server/src/connect-channel.ts).
4. A new name needs `ChannelName` in the contracts and a migration for the check of `channel_connections`.
