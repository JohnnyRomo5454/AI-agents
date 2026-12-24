# CRM bridge

An example that connects the agents of this repository to
[AI-automation](https://github.com/JohnnyRomo5454/AI-automation). That repository has no HTTP server of its own,
so this is the smallest one that gives its `lead-capture` module a door.

```
agent → WebhookCrm (signed webhook) → bridge → lead-capture → CRM
```

The agent sends the fields of a website form (`first name`, `email`, `phone`, `service`, `message`), so the
module deduplicates, scores and assigns the lead as it does with any other.

## Run it

```bash
CRM_WEBHOOK_SECRET=<a long secret> npm start --workspace @ai-agents/crm-bridge
```

It runs over the in-memory CRM and the rule-based AI of that repository: nothing is stored and no account is
needed. To use it for real, pass the adapter of your CRM and of your model in `bridge.ts`.

To point an assistant at a bridge on the same machine, the operator has to allow that address, because webhooks
to addresses inside the network are refused:

```ts
new WebhookCrm({ clock, fetch: guardedFetch({ trusted: ["http://127.0.0.1:8788"] }), target: () => ({ url: "http://127.0.0.1:8788", notesUrl: "http://127.0.0.1:8788", secret }) });
```

## What is proved, and what is not

`test/joint.test.ts` has a chat on the website end in one scored and assigned lead, with the model that is in
this repository for tests and the fake CRM and AI of AI-automation. It says nothing about the quality of a real
model, and nothing was tried against a real CRM.

The code of AI-automation is a [fixed copy](vendor/README.md) of one commit.
